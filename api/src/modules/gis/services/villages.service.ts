import { randomUUID } from 'node:crypto';
import { chmod, copyFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../auth/services/admin-transaction.service.js';
import type { Tx } from '../../auth/services/auth-audit.service.js';
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import {
  type ListQuery,
  type Page,
  matches,
  paged,
} from '../../users/list-page.js';
import type { Env } from '../../../config/env.js';
import { DatasetsService } from './datasets.service.js';
import { GdalService } from './gdal.service.js';
import { TEHSIL_FIELD, tehsilNameOf } from '../utils/tehsil.js';
import {
  DATASET_COLUMNS,
  type DatasetRow,
  GisAccess,
  type GisAdminPermission,
} from './gis-access.service.js';
import { ImportService } from './import.service.js';
import { StorageService } from './storage.service.js';
import { ImportProblem, openSources } from '../utils/gis-sources.js';
import { type ReceivedFile, receiveUpload } from '../utils/receive-upload.js';
import { type CheckedUpload, checkUpload } from '../utils/upload-file.js';

export interface VillageFields {
  /** A code value of the field GIS002 (Master data > Code values). */
  tehsilCode: string;
  name: string;
  description: string | null;
}

const TEHSIL_NAME = sql.raw(tehsilNameOf('v'));

/** A village's file that passed the checks: what kind of file it is, and the upload itself. */
interface CheckedFile {
  checked: CheckedUpload;
  file: ReceivedFile;
}

/** An unpacked archive may be this many times larger than the upload limit, and no more. */
const UNPACKED_FACTOR = 12;

/**
 * Villages: a number of their own (village_id), a name, and their file. The file is kept exactly as uploaded, as the
 * village's own GIS file (its place is the village: gis.villages.place_cd): imported, shown, surveyed and exported with
 * the schemes whose files lie in the village. Nothing is worked out from it. Managed on the Villages screen; every GIS
 * file names the villages it lies in.
 */
@Injectable()
export class VillagesService {
  private readonly maxBytes: number;
  private readonly tmp: string;

  constructor(
    private readonly access: GisAccess,
    private readonly gdal: GdalService,
    private readonly datasets: DatasetsService,
    private readonly imports: ImportService,
    private readonly storage: StorageService,
    config: ConfigService<Env, true>,
  ) {
    this.maxBytes = config.get('UPLOAD_MAX_MB', { infer: true }) * 1024 * 1024;
    this.tmp = config.get('UPLOAD_TMP_DIR', { infer: true });
  }

  receive(
    stream: Readable & { truncated?: boolean },
    fileName: string,
  ): Promise<ReceivedFile> {
    return receiveUpload(stream, fileName, this.tmp, this.maxBytes);
  }

  /** Refuses before the file is read from the network. */
  authorize(
    actor: Actor,
    client: ClientInfo,
    permission: GisAdminPermission,
  ): Promise<void> {
    return this.access.forAdmin(
      actor,
      client,
      permission,
      async () => undefined,
    );
  }

  /** Every village, for the Villages screen. */
  /** One page of the villages, newest first; the words are looked for in the number, name, tehsil, description and file name. */
  list(
    actor: Actor,
    client: ClientInfo,
    q: ListQuery,
  ): Promise<Page<Record<string, unknown>>> {
    return this.access.forAdmin(actor, client, 'gis_village.VIEW', (tx) =>
      paged(
        tx,
        sql`
        SELECT v.village_id::int AS id, v.name, v.tehsil_code AS "tehsilCode", ${TEHSIL_NAME} AS "tehsilName", v.description, v.source_format AS "sourceFormat", v.original_filename AS "fileName",
               v.file_size::float8 AS "fileSize", own.bbox,
               (SELECT count(*)::int FROM gis.dataset_villages dv JOIN gis.datasets d ON d.dataset_id = dv.dataset_id
                 WHERE dv.village_id = v.village_id AND d.status <> 'DELETED') AS "fileCount",
               own.dataset_id AS "ownFileId", own.status AS "ownFileStatus", own.feature_count AS "ownFeatureCount",
               own.stage AS "ownFileStage", own.error AS "ownFileError",
               -- A village without its whole file (made before files were kept) can get it back from a GIS file with the same bytes.
               CASE WHEN own.dataset_id IS NULL THEN (
                 SELECT jsonb_build_object('id', d.dataset_id::int, 'name', d.name)
                   FROM gis.imports i JOIN gis.datasets d ON d.dataset_id = i.dataset_id
                  WHERE i.file_sha256 = v.file_sha256 AND i.status = 'DONE' AND d.status = 'READY' AND d.scheme_cd > 0
                  ORDER BY i.import_id DESC LIMIT 1) END AS "restoreFrom",
               v.updated_at AS "updatedAt", u.full_name AS "updatedBy"`,
        sql`FROM gis.villages v
          JOIN auth.users u ON u.user_id = COALESCE(v.updated_by, v.created_by)
          LEFT JOIN LATERAL (
            SELECT d.dataset_id::int, d.status, d.feature_count::float8, i.stage, i.error,
                   CASE WHEN d.bbox IS NOT NULL THEN ARRAY[ST_XMin(d.bbox), ST_YMin(d.bbox), ST_XMax(d.bbox), ST_YMax(d.bbox)] END AS bbox
              FROM gis.datasets d
              LEFT JOIN LATERAL (SELECT i.stage, i.error FROM gis.imports i WHERE i.dataset_id = d.dataset_id ORDER BY i.import_id DESC LIMIT 1) i ON TRUE
             WHERE d.scheme_cd = v.place_cd AND d.status <> 'DELETED' AND d.source_format IS DISTINCT FROM 'SURVEY') own ON TRUE
         WHERE v.status = 'ACTIVE'
           AND ${matches(q.q, sql`'#' || v.village_id`, sql`v.name`, TEHSIL_NAME, sql`v.description`, sql`v.original_filename`)}`,
        sql`v.village_id DESC`,
        q,
      ),
    );
  }

  /** The villages a GIS file can be placed in: for whoever uploads or edits files, and for the Villages screen. */
  choices(actor: Actor, client: ClientInfo) {
    return this.access.forAdmin(
      actor,
      client,
      ['gis_file.CREATE', 'gis_file.UPDATE', 'gis_village.VIEW'],
      async (tx) => {
        const { rows } = await tx.execute(
          sql`SELECT v.village_id::int AS id, v.name, ${TEHSIL_NAME} AS "tehsilName" FROM gis.villages v WHERE v.status = 'ACTIVE' ORDER BY lower(v.name), v.village_id`,
        );
        return rows;
      },
    );
  }

  /** The tehsils a village can be in: the active code values of the field GIS002, for the Villages screen. */
  tehsils(actor: Actor, client: ClientInfo) {
    return this.access.forAdmin(
      actor,
      client,
      ['gis_village.CREATE', 'gis_village.UPDATE'],
      async (tx) => {
        const { rows } = await tx.execute(
          sql`SELECT code, value AS name FROM master.code_value WHERE field_code = ${TEHSIL_FIELD} AND status = 'ACTIVE' ORDER BY lower(value)`,
        );
        return rows;
      },
    );
  }

  /** A new village with its file: the file is checked now, stored as it is and imported in the background. */
  async create(
    actor: Actor,
    client: ClientInfo,
    fields: VillageFields,
    file: ReceivedFile,
  ): Promise<{ id: number }> {
    try {
      const upload = await this.read(file);
      let key = '';
      const created = await this.access
        .forAdmin(actor, client, 'gis_village.CREATE', async (tx) => {
          await this.requireTehsil(tx, fields.tehsilCode);
          const { rows } = await tx.execute<{ id: number }>(sql`
          INSERT INTO gis.villages (tehsil_code, name, description, source_format, original_filename, file_size, file_sha256, created_by, updated_by)
          VALUES (${fields.tehsilCode}, ${fields.name}, ${fields.description}, ${upload.checked.format}, ${file.fileName}, ${file.size},
                  ${file.sha256}, ${actor.userId}, ${actor.userId})
          RETURNING village_id::int AS id`);
          const id = rows[0]!.id;
          const own = await this.addOwnFile(
            tx,
            actor,
            client,
            id,
            fields.name,
            upload,
            (stored) => (key = stored),
          );
          await this.event(tx, actor, client, 'VILLAGE_CREATED', {
            villageId: id,
            tehsilCode: fields.tehsilCode,
            name: fields.name,
            fileId: own.id,
            ...this.fileDetail(upload),
          });
          return { id, own };
        })
        .catch(async (error: unknown) => {
          if (key) await this.storage.remove(key);
          throw error;
        });
      await this.datasets.handOver(created.own.id, created.own.importId, file);
      return { id: created.id };
    } finally {
      await rm(file.dir, { recursive: true, force: true });
    }
  }

  /**
   * Tehsil, name and description; with a file, the village's file is replaced. A file that has surveys is not replaced:
   * its plots' history would leave the map.
   */
  async update(
    actor: Actor,
    client: ClientInfo,
    id: number,
    fields: VillageFields,
    file: ReceivedFile | null,
  ): Promise<void> {
    try {
      const upload = file ? await this.read(file) : null;
      let key = '';
      const changed = await this.access
        .forAdmin(actor, client, 'gis_village.UPDATE', async (tx) => {
          const before = await this.locked(tx, id);
          await this.requireTehsil(tx, fields.tehsilCode);
          let retired: number | null = null;
          let own: { id: number; importId: number } | null = null;
          if (upload) {
            retired = await this.retireOwnFile(tx, actor, id, 'replaced');
            own = await this.addOwnFile(
              tx,
              actor,
              client,
              id,
              fields.name,
              upload,
              (stored) => (key = stored),
            );
          }
          await tx.execute(sql`
          UPDATE gis.villages
             SET tehsil_code = ${fields.tehsilCode}, name = ${fields.name}, description = ${fields.description}, updated_by = ${actor.userId}, updated_at = now()
                 ${
                   upload
                     ? sql`, source_format = ${upload.checked.format}, original_filename = ${upload.file.fileName},
                            file_size = ${upload.file.size}, file_sha256 = ${upload.file.sha256}`
                     : sql``
                 }
           WHERE village_id = ${id}`);
          if (!upload && fields.name !== before.name)
            await this.renameOwnFile(tx, actor, id, before.name, fields.name);
          await this.event(tx, actor, client, 'VILLAGE_UPDATED', {
            villageId: id,
            from: { tehsilCode: before.tehsilCode, name: before.name },
            to: { tehsilCode: fields.tehsilCode, name: fields.name },
            ...(upload
              ? {
                  ...this.fileDetail(upload),
                  fileId: own!.id,
                  replacedFileId: retired,
                }
              : {}),
          });
          return { retired, own };
        })
        .catch(async (error: unknown) => {
          if (key) await this.storage.remove(key);
          throw error;
        });
      if (changed.own)
        await this.datasets.handOver(
          changed.own.id,
          changed.own.importId,
          file!,
        );
      if (changed.retired !== null)
        await this.imports.enqueuePurge(changed.retired);
    } finally {
      if (file) await rm(file.dir, { recursive: true, force: true });
    }
  }

  /**
   * A village is kept while other GIS files lie in it (they are placed in other villages first) or while its plots have
   * surveys. Its own file goes with it. The rows stay.
   */
  async remove(actor: Actor, client: ClientInfo, id: number): Promise<void> {
    const retired = await this.access.forAdmin(
      actor,
      client,
      'gis_village.DELETE',
      async (tx) => {
        const village = await this.locked(tx, id);
        const { rows } = await tx.execute<{ files: number }>(sql`
        SELECT count(*)::int AS files FROM gis.dataset_villages dv JOIN gis.datasets d ON d.dataset_id = dv.dataset_id
         WHERE dv.village_id = ${id} AND d.status <> 'DELETED' AND d.scheme_cd <> -${id}::int`);
        const { files } = rows[0]!;
        if (files > 0) {
          throw new ConflictException(
            `${files} other GIS ${files === 1 ? 'file lies' : 'files lie'} in this village. Choose other villages for ${files === 1 ? 'it' : 'them'} first`,
          );
        }
        await this.requireNoSurveys(tx, id, 'deleted');
        const own = await this.retireOwnFile(tx, actor, id, 'deleted');
        // The village's "Surveyor-added plots" (empty: there are no surveys) goes too.
        await tx.execute(sql`
        WITH gone AS (
          UPDATE gis.datasets SET status = 'DELETED', deleted_by = ${actor.userId}, deleted_at = now(), updated_by = ${actor.userId}, updated_at = now()
           WHERE scheme_cd = -${id}::int AND status <> 'DELETED' RETURNING dataset_id)
        UPDATE gis.layers SET is_live = FALSE WHERE dataset_id IN (SELECT dataset_id FROM gone) AND is_live`);
        await tx.execute(sql`
        UPDATE gis.villages SET status = 'DELETED', deleted_by = ${actor.userId}, deleted_at = now(), updated_by = ${actor.userId}, updated_at = now()
         WHERE village_id = ${id}`);
        await this.event(tx, actor, client, 'VILLAGE_DELETED', {
          villageId: id,
          name: village.name,
          fileId: own,
        });
        return own;
      },
    );
    if (retired !== null) await this.imports.enqueuePurge(retired);
  }

  /**
   * A village made before whole files were kept gets its file back from a GIS file uploaded with the same bytes (same
   * SHA-256): the stored original is copied and imported as the village's file. The caller must be allowed to see that
   * GIS file. Refused when the village already has its file or no such GIS file exists.
   */
  async restore(
    actor: Actor,
    client: ClientInfo,
    id: number,
  ): Promise<{ fileId: number }> {
    let key = '';
    const restored = await this.access
      .forAdmin(actor, client, 'gis_village.UPDATE', async (tx) => {
        const village = await this.locked(tx, id);
        const { rows: own } = await tx.execute(sql`
          SELECT 1 FROM gis.datasets WHERE scheme_cd = -${id}::int AND status <> 'DELETED' AND source_format IS DISTINCT FROM 'SURVEY'`);
        if (own[0])
          throw new ConflictException('This village already has its file');
        const { rows: sources } = await tx.execute<
          DatasetRow & { importId: number } & Record<string, unknown>
        >(sql`
          SELECT ${DATASET_COLUMNS}, i.import_id::int AS "importId"
            FROM gis.villages v
            JOIN gis.imports i ON i.file_sha256 = v.file_sha256 AND i.status = 'DONE'
            JOIN gis.datasets d ON d.dataset_id = i.dataset_id AND d.status = 'READY' AND d.scheme_cd > 0
           WHERE v.village_id = ${id}
           ORDER BY i.import_id DESC LIMIT 1`);
        const source = sources[0];
        if (!source) {
          throw new NotFoundException(
            "No GIS file has the same bytes as this village's file. Upload the file with Edit",
          );
        }
        const decision = await this.access.decide(
          tx,
          client,
          'gis_file.VIEW',
          source,
        );
        if (!decision.allowed) {
          throw new NotFoundException(
            "No GIS file has the same bytes as this village's file. Upload the file with Edit",
          );
        }
        const file = await this.datasets.addCopy(
          tx,
          actor,
          client,
          {
            name: village.name,
            description: null,
            nodeCd: -id,
            villageIds: [id],
          },
          source.importId,
          (stored) => (key = stored),
        );
        await this.event(tx, actor, client, 'VILLAGE_FILE_RESTORED', {
          villageId: id,
          name: village.name,
          fileId: file.id,
          fromFileId: source.id,
          fromImportId: source.importId,
        });
        return file;
      })
      .catch(async (error: unknown) => {
        if (key) await this.storage.remove(key);
        throw error;
      });
    await this.datasets.handOver(restored.id, restored.importId, null);
    return { fileId: restored.id };
  }

  /** The village's file as a GIS file of the village (its place), named after the village and lying in it. */
  private addOwnFile(
    tx: Tx,
    actor: Actor,
    client: ClientInfo,
    villageId: number,
    name: string,
    { checked, file }: CheckedFile,
    onKey: (key: string) => void,
  ): Promise<{ id: number; importId: number }> {
    return this.datasets.addFile(
      tx,
      actor,
      client,
      { name, description: null, nodeCd: -villageId, villageIds: [villageId] },
      file,
      checked,
      onKey,
    );
  }

  /**
   * Takes the village's current file off the map (its features and original are purged after the commit: the caller
   * queues that with the id returned). Refused while it is still being imported or when its plots have surveys.
   */
  private async retireOwnFile(
    tx: Tx,
    actor: Actor,
    villageId: number,
    how: 'replaced' | 'deleted',
  ): Promise<number | null> {
    const { rows } = await tx.execute<{ id: number; status: string }>(sql`
      SELECT dataset_id::int AS id, status FROM gis.datasets
       WHERE scheme_cd = -${villageId}::int AND status <> 'DELETED' AND source_format IS DISTINCT FROM 'SURVEY' FOR UPDATE`);
    const own = rows[0];
    if (!own) return null;
    if (own.status === 'PROCESSING') {
      throw new ConflictException(
        'The village file is still being processed. Wait until it has finished',
      );
    }
    await this.requireNoSurveys(tx, villageId, how);
    await tx.execute(sql`
      UPDATE gis.datasets SET status = 'DELETED', deleted_by = ${actor.userId}, deleted_at = now(), updated_by = ${actor.userId}, updated_at = now()
       WHERE dataset_id = ${own.id}`);
    await tx.execute(
      sql`UPDATE gis.layers SET is_live = FALSE WHERE dataset_id = ${own.id} AND is_live`,
    );
    return own.id;
  }

  /** Surveys of the village's plots keep its file: their history must stay on the map. */
  private async requireNoSurveys(
    tx: Tx,
    villageId: number,
    how: 'replaced' | 'deleted',
  ): Promise<void> {
    const { rows } = await tx.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM survey.submissions WHERE scheme_cd = -${villageId}::int`);
    const n = rows[0]!.n;
    if (n > 0) {
      throw new ConflictException(
        `The plots of this village have ${n} ${n === 1 ? 'survey' : 'surveys'}: its file cannot be ${how}`,
      );
    }
  }

  /** The village's file is named after the village (and its only layer after the file). */
  private async renameOwnFile(
    tx: Tx,
    actor: Actor,
    villageId: number,
    from: string,
    to: string,
  ): Promise<void> {
    const { rows } = await tx.execute<{ id: number }>(sql`
      UPDATE gis.datasets SET name = ${to}, updated_by = ${actor.userId}, updated_at = now()
       WHERE scheme_cd = -${villageId}::int AND status <> 'DELETED' AND source_format IS DISTINCT FROM 'SURVEY'
      RETURNING dataset_id::int AS id`);
    if (!rows[0]) return;
    await tx.execute(sql`
      UPDATE gis.layers SET name = ${to}
       WHERE dataset_id = ${rows[0].id} AND is_live AND name = ${from}
         AND (SELECT count(*) FROM gis.layers WHERE dataset_id = ${rows[0].id} AND is_live) = 1`);
  }

  private async locked(
    tx: Tx,
    id: number,
  ): Promise<{ name: string; tehsilCode: string | null }> {
    const { rows } = await tx.execute<{
      name: string;
      tehsilCode: string | null;
    }>(
      sql`SELECT name, tehsil_code AS "tehsilCode" FROM gis.villages WHERE village_id = ${id} AND status = 'ACTIVE' FOR UPDATE`,
    );
    if (!rows[0]) {
      throw new NotFoundException('Village not found');
    }
    return rows[0];
  }

  /** A village is placed in one of the tehsils of the master data. */
  private async requireTehsil(tx: Tx, code: string): Promise<void> {
    const { rows } = await tx.execute(
      sql`SELECT 1 FROM master.code_value WHERE field_code = ${TEHSIL_FIELD} AND code = ${code} AND status = 'ACTIVE'`,
    );
    if (!rows[0]) {
      throw new BadRequestException('Choose a tehsil from the list');
    }
  }

  /**
   * Checks the village's file before it is kept: an allowed kind of GIS file within the size limits (archives too), that
   * GDAL opens and that holds features. Read from a copy: the upload itself is kept as it is. A file that fails a check is
   * refused with the reason; one that passes is never changed. The caller removes the upload afterwards.
   */
  private async read(file: ReceivedFile): Promise<CheckedFile> {
    const dir = join(this.tmp, `village-${randomUUID()}`);
    try {
      const checked = await checkUpload(
        file.path,
        file.fileName,
        this.maxBytes * UNPACKED_FACTOR,
      );
      // Readable by the GDAL container's user; the directory name is unguessable and it lives for seconds.
      await mkdir(dir, { recursive: true, mode: 0o755 });
      const input = join(dir, `input.${checked.extension}`);
      await copyFile(file.path, input);
      await chmod(input, 0o644);
      const sources = await openSources(
        this.gdal,
        {
          dir,
          extension: checked.extension,
          entries: checked.entries,
          fileName: file.fileName,
          format: checked.format,
          maxUnpacked: this.maxBytes * UNPACKED_FACTOR,
        },
        [],
      );
      if (
        sources.reduce((sum, source) => sum + source.info.featureCount, 0) === 0
      ) {
        throw new BadRequestException('The file holds no features');
      }
      return { checked, file };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw new BadRequestException(
        error instanceof ImportProblem
          ? error.message
          : 'The file could not be read. Check that it opens in a GIS program, then try again',
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  private fileDetail({ checked, file }: CheckedFile) {
    return {
      fileName: file.fileName,
      bytes: file.size,
      sha256: file.sha256.toString('hex'),
      format: checked.format,
    };
  }

  private event(
    tx: Tx,
    actor: Actor,
    client: ClientInfo,
    type: string,
    detail: object,
  ): Promise<void> {
    return this.access.event(
      client,
      actor,
      'DATA',
      type,
      'SUCCESS',
      detail,
      tx,
    );
  }
}
