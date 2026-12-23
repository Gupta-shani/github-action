import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../auth/services/admin-transaction.service.js';
import type { Tx } from '../../auth/services/auth-audit.service.js';
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import type { Env } from '../../../config/env.js';
import {
  DATASET_ATTRIBUTES_SQL,
  type DatasetRow,
  GisAccess,
  type GisPermission,
} from './gis-access.service.js';
import { ImportService } from './import.service.js';
import { type Page, matches, paged } from '../../users/list-page.js';
import type { DatasetSearchQuery } from '../dto/dataset.dto.js';
import { StorageService } from './storage.service.js';
import { type ReceivedFile, receiveUpload } from '../utils/receive-upload.js';
import { type CheckedUpload, checkUpload } from '../utils/upload-file.js';

export interface DatasetFields {
  name: string;
  description: string | null;
  nodeCd: number;
  /** The villages the file lies in: one at least. */
  villageIds: number[];
}

export interface HierarchyNode {
  cd: number;
  level: number;
  name: string;
  path: string;
  /** The node directly above: the zone of a project. */
  parent: { cd: number; name: string } | null;
}

/** What an upload answers: `settled` = the file was already processed (or refused) when the answer was sent. */
export interface Queued {
  id: number;
  importId: number;
  settled: boolean;
}

/** How long an upload request waits for the import to finish before answering "it is being processed". */
const QUICK_IMPORT_MS = 2500;
const LEVELS = [1, 2, 3, 4, 5, 6, 7] as const;
/** An unpacked archive may be this many times larger than the upload limit, and no more. */
const UNPACKED_FACTOR = 12;

/**
 * The names of a dataset's place and zone (aliased d), read from the hierarchy (their codes are stored on the dataset).
 * A code is found at its own level and again as the leaf of its row, so the highest level wins. A village's file (negative
 * place code) is named by its village and has no zone. Each place the files are in is named once (k), not once per file:
 * with 10,000 schemes a lookup per file read the whole tree 2,000 times. Join it as "place".
 */
const PLACE = sql.raw(
  `LEFT JOIN (
     SELECT k.cd, n.name, n.zone_name
       FROM (SELECT DISTINCT scheme_cd AS cd FROM gis.datasets WHERE status <> 'DELETED' OFFSET 0) k
       CROSS JOIN LATERAL (
         (SELECT CASE k.cd ${LEVELS.map((n) => `WHEN h.lvl${n}_cd THEN h.lvl${n}_value`).join(' ')} ELSE h.leaf_value END AS name,
                 h.lvl2_value AS zone_name
            FROM master.proj_hier h
           WHERE k.cd IN (${LEVELS.map((n) => `h.lvl${n}_cd`).join(', ')}, h.leaf_cd)
           ORDER BY CASE k.cd ${LEVELS.map((n) => `WHEN h.lvl${n}_cd THEN ${n}`).join(' ')} ELSE 8 END
           LIMIT 1)
         UNION ALL
         (SELECT v.name, NULL FROM gis.villages v WHERE k.cd < 0 AND v.place_cd = k.cd)
         LIMIT 1) n
   ) place ON place.cd = d.scheme_cd`,
);

const isUniqueViolation = (error: unknown): boolean =>
  [error, (error as { cause?: unknown })?.cause].some(
    (e) => (e as { code?: string } | null)?.code === '23505',
  );

const NAME_TAKEN =
  'A GIS file with this name already exists in this scheme or zone. Choose another name';

/** GIS files: upload, describe, delete, download. Every method checks access in the database first. */
@Injectable()
export class DatasetsService implements OnModuleInit {
  private readonly logger = new Logger(DatasetsService.name);
  private readonly maxBytes: number;
  private readonly tmp: string;

  constructor(
    private readonly access: GisAccess,
    private readonly imports: ImportService,
    private readonly storage: StorageService,
    config: ConfigService<Env, true>,
  ) {
    this.maxBytes = config.get('UPLOAD_MAX_MB', { infer: true }) * 1024 * 1024;
    this.tmp = config.get('UPLOAD_TMP_DIR', { infer: true });
  }

  /**
   * Uploads and exports are written to the work folder first. If this user cannot write there, every upload fails:
   * say so when the API starts, with the reason, instead of leaving it to the first person who uploads a file.
   */
  async onModuleInit(): Promise<void> {
    try {
      await mkdir(this.tmp, { recursive: true });
      await access(this.tmp, constants.W_OK);
    } catch (error) {
      this.logger.error(
        `UPLOAD_TMP_DIR (${this.tmp}) cannot be written by the API: uploads and exports will fail. ` +
          `Give it to the user the API runs as, or point UPLOAD_TMP_DIR at a folder that user owns. ${(error as Error).message}`,
      );
    }
  }

  /** Every file the caller may see, newest first, for the map (at most 500). */
  list(actor: Actor, client: ClientInfo) {
    return this.access.tx(actor, client, async (tx) => {
      const { rows } =
        await tx.execute(sql`${this.listed()} ${this.visible(client)}
         ORDER BY d.updated_at DESC, d.dataset_id DESC
         LIMIT 500`);
      return rows;
    });
  }

  /**
   * One page of the GIS files screen, newest first: the files of schemes and zones (a village's own file is on the Villages
   * screen), of one zone, holding the words in the name, place, villages, description or uploader.
   */
  search(
    actor: Actor,
    client: ClientInfo,
    q: DatasetSearchQuery,
  ): Promise<Page<Record<string, unknown>>> {
    return this.access.tx(actor, client, (tx) =>
      paged(
        tx,
        this.listed(),
        sql`${this.visible(client)}
           AND COALESCE(d.scheme_cd, 0) >= 0
           AND ${q.zoneCd === undefined ? sql`TRUE` : sql`d.zone_cd = ${q.zoneCd}`}
           AND ${matches(
             q.q,
             sql`d.name`,
             sql`place.zone_name`,
             sql`place.name`,
             sql`d.description`,
             sql`u.full_name`,
             sql`(SELECT string_agg(v.name, ' ') FROM gis.dataset_villages dv JOIN gis.villages v ON v.village_id = dv.village_id
                   WHERE dv.dataset_id = d.dataset_id AND v.status = 'ACTIVE')`,
           )}`,
        sql`d.updated_at DESC, d.dataset_id DESC`,
        q,
      ),
    );
  }

  /** The zones of the files on the GIS files screen, A to Z, for its zone filter. */
  zones(
    actor: Actor,
    client: ClientInfo,
  ): Promise<{ cd: number; name: string }[]> {
    return this.access.tx(actor, client, async (tx) => {
      const { rows } = await tx.execute<{ cd: number; name: string }>(sql`
        SELECT DISTINCT d.zone_cd::int AS cd, COALESCE(place.zone_name, '') AS name
          ${this.visible(client)} AND COALESCE(d.scheme_cd, 0) >= 0 AND d.zone_cd IS NOT NULL
         ORDER BY 2, 1`);
      return rows;
    });
  }

  /** The columns of a listed file. */
  private listed() {
    return sql`
        SELECT d.dataset_id::int AS id, d.name, d.description, d.scheme_cd AS "nodeCd", place.name AS "nodeName",
               CASE WHEN d.scheme_cd < 0 THEN -d.scheme_cd END AS "ownerVillageId", d.zone_cd AS "zoneCd", place.zone_name AS "zoneName",
               d.status, d.version, d.feature_count::float8 AS "featureCount", d.source_format AS "sourceFormat",
               CASE WHEN d.bbox IS NOT NULL THEN ARRAY[ST_XMin(d.bbox), ST_YMin(d.bbox), ST_XMax(d.bbox), ST_YMax(d.bbox)] END AS bbox,
               d.created_at AS "createdAt", u.full_name AS "createdBy",
               (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', v.village_id::int, 'name', v.name) ORDER BY v.name, v.village_id), '[]')
                  FROM gis.dataset_villages dv JOIN gis.villages v ON v.village_id = dv.village_id
                 WHERE dv.dataset_id = d.dataset_id AND v.status = 'ACTIVE') AS villages,
               (SELECT jsonb_build_object('stage', i.stage, 'progress', i.progress, 'error', i.error)
                  FROM gis.imports i WHERE i.dataset_id = d.dataset_id ORDER BY i.import_id DESC LIMIT 1) AS "lastImport",
               dec.can_update AS "canUpdate", dec.can_delete AS "canDelete", dec.can_export AS "canExport"`;
  }

  /**
   * FROM and WHERE of the files the caller may see, with what they may do to each (dec). A decision depends only on the
   * file's place and attributes, which many files share: it is made once per distinct pair (dec), not once per file. With
   * 2,000 files that took the list from seconds to milliseconds.
   */
  private visible(client: ClientInfo) {
    const env = this.access.env(client);
    const may = (permission: GisPermission) =>
      sql`(master.authorize(${permission}, k.scheme_cd, k.attrs, ${env}::jsonb)).allowed`;
    return sql`
          FROM gis.datasets d
          JOIN auth.users u ON u.user_id = d.created_by
          ${PLACE}
          JOIN (SELECT k.scheme_cd, k.attrs, ${may('gis_file.VIEW')} AS can_view, ${may('gis_file.UPDATE')} AS can_update,
                       ${may('gis_file.DELETE')} AS can_delete, ${may('gis_file.EXPORT')} AS can_export
                  -- OFFSET 0: the planner must not push the decision down to every file of the inner list.
                  FROM (SELECT DISTINCT d.scheme_cd, ${DATASET_ATTRIBUTES_SQL} AS attrs FROM gis.datasets d WHERE d.status <> 'DELETED' OFFSET 0) k
               ) dec ON dec.scheme_cd = d.scheme_cd AND dec.attrs = ${DATASET_ATTRIBUTES_SQL}
         WHERE d.status <> 'DELETED' AND dec.can_view
           -- "Surveyor-added plots" is listed once it has an approved plot (a photo upload can make it before any is sent).
           AND (d.source_format IS DISTINCT FROM 'SURVEY' OR d.feature_count > 0)`;
  }

  /** The projects and zones in which the caller holds a permission: the choices of the "Scheme or zone" field. */
  nodes(
    actor: Actor,
    client: ClientInfo,
    permission: GisPermission,
  ): Promise<HierarchyNode[]> {
    return this.access.tx(actor, client, (tx) =>
      this.permittedNodes(tx, permission),
    );
  }

  /**
   * Called BEFORE the file is read from the network: someone who may not upload here is refused without the server
   * having stored a byte of their file.
   */
  async authorizeCreate(
    actor: Actor,
    client: ClientInfo,
    fields: DatasetFields,
  ): Promise<void> {
    const decision = await this.access.tx(actor, client, async (tx) => {
      const node = await this.node(tx, fields.nodeCd);
      const decided = await this.access.decide(
        tx,
        client,
        'gis_file.CREATE',
        this.proposed(actor, node.cd),
      );
      return {
        ...decided,
        message: decided.allowed
          ? ''
          : await this.access.refusalMessage(tx, decided),
      };
    });
    if (!decision.allowed) {
      await this.access.denied(actor, client, 'gis_file.CREATE', decision, {
        nodeCd: fields.nodeCd,
        name: fields.name,
      });
      throw new ForbiddenException(decision.message);
    }
  }

  /** Stores the upload in a private temporary directory, bounded in size, and returns its size and SHA-256. */
  receive(
    stream: Readable & { truncated?: boolean },
    fileName: string,
  ): Promise<ReceivedFile> {
    return receiveUpload(stream, fileName, this.tmp, this.maxBytes);
  }

  async create(
    actor: Actor,
    client: ClientInfo,
    fields: DatasetFields,
    file: ReceivedFile,
  ): Promise<Queued> {
    try {
      const checked = await checkUpload(
        file.path,
        file.fileName,
        this.maxBytes * UNPACKED_FACTOR,
      );
      let key = '';
      const created = await this.access
        .tx(actor, client, async (tx) => {
          const node = await this.node(tx, fields.nodeCd);
          const decision = await this.access.decide(
            tx,
            client,
            'gis_file.CREATE',
            this.proposed(actor, node.cd),
          );
          if (!decision.allowed) {
            throw new ForbiddenException(
              await this.access.refusalMessage(tx, decision),
            );
          }
          return this.addFile(
            tx,
            actor,
            client,
            { ...fields, nodeCd: node.cd },
            file,
            checked,
            (stored) => (key = stored),
          );
        })
        .catch(async (error: unknown) => {
          if (key) await this.storage.remove(key);
          throw isUniqueViolation(error)
            ? new ConflictException(NAME_TAKEN)
            : error;
        });
      return await this.handOver(created.id, created.importId, file);
    } finally {
      await rm(file.dir, { recursive: true, force: true });
    }
  }

  /**
   * A new GIS file at a place (a scheme, or a village's own file): its row, its villages, its import and the original in
   * the object store, inside the caller's transaction, with the upload event. The caller has checked the right to do it.
   * `onKey` learns the storage key before the original is stored: on a failed transaction the caller removes it from the
   * store; after the commit it calls handOver().
   */
  async addFile(
    tx: Tx,
    actor: Actor,
    client: ClientInfo,
    fields: DatasetFields,
    file: ReceivedFile,
    checked: CheckedUpload,
    onKey: (key: string) => void,
  ): Promise<{ id: number; importId: number }> {
    const id = await this.insertFile(tx, actor, fields);
    const key = this.storageKey(id, 1, checked);
    onKey(key);
    const importId = await this.addImport(tx, actor, id, 1, checked, file, key);
    await this.access.event(
      client,
      actor,
      'DATA',
      'GIS_FILE_UPLOADED',
      'SUCCESS',
      {
        ...this.fileDetail(id, importId, fields.name, file, checked),
        nodeCd: fields.nodeCd,
        villageIds: fields.villageIds,
      },
      tx,
    );
    return { id, importId };
  }

  /**
   * A new GIS file made from the stored original of an earlier upload (import `sourceImportId`): the original is copied in
   * the object store, so either file can be deleted later without the other. Otherwise as addFile(); the caller has
   * checked the right to read the source and to add the file. After the commit, handOver(id, importId, null).
   */
  async addCopy(
    tx: Tx,
    actor: Actor,
    client: ClientInfo,
    fields: DatasetFields,
    sourceImportId: number,
    onKey: (key: string) => void,
  ): Promise<{ id: number; importId: number }> {
    const { rows: source } = await tx.execute<{
      key: string;
      fileName: string;
      size: number;
      sha256: Buffer;
      format: string;
      entries: unknown;
    }>(sql`
      SELECT storage_key AS key, original_filename AS "fileName", file_size::float8 AS size, file_sha256 AS sha256,
             source_format AS format, source_entries AS entries
        FROM gis.imports WHERE import_id = ${sourceImportId}`);
    const original = source[0];
    if (!original)
      throw new BadRequestException('The stored file was not found');
    const id = await this.insertFile(tx, actor, fields);
    const extension = original.key.slice(original.key.lastIndexOf('.') + 1);
    const key = `gis/originals/${id}/v1-${randomUUID()}.${extension}`;
    onKey(key);
    const dir = join(this.tmp, `copy-${randomUUID()}`);
    try {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const local = join(dir, `original.${extension}`);
      await this.storage.download(original.key, local);
      await this.storage.put(key, local, original.size);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    const { rows: imported } = await tx.execute<{ id: number }>(sql`
      INSERT INTO gis.imports (dataset_id, version, source_format, original_filename, storage_key, file_size, file_sha256, source_entries, created_by)
      VALUES (${id}, 1, ${original.format}, ${original.fileName}, ${key}, ${original.size}, ${original.sha256}, ${JSON.stringify(original.entries)}::jsonb, ${actor.userId})
      RETURNING import_id::int AS id`);
    const importId = imported[0]!.id;
    await this.access.event(
      client,
      actor,
      'DATA',
      'GIS_FILE_UPLOADED',
      'SUCCESS',
      {
        datasetId: id,
        importId,
        name: fields.name,
        fileName: original.fileName,
        bytes: original.size,
        sha256: original.sha256.toString('hex'),
        format: original.format,
        nodeCd: fields.nodeCd,
        villageIds: fields.villageIds,
        copiedFromImportId: sourceImportId,
      },
      tx,
    );
    return { id, importId };
  }

  /** The dataset row of a new file at its place, with the villages it lies in. */
  private async insertFile(
    tx: Tx,
    actor: Actor,
    fields: DatasetFields,
  ): Promise<number> {
    const { rows } = await tx.execute<{ id: number }>(sql`
      INSERT INTO gis.datasets (name, description, scheme_cd, created_by, updated_by)
      VALUES (${fields.name}, ${fields.description}, ${fields.nodeCd}, ${actor.userId}, ${actor.userId})
      RETURNING dataset_id::int AS id`);
    await this.setVillages(tx, rows[0]!.id, fields.villageIds);
    return rows[0]!.id;
  }

  /** Name, description and the project. Moving a file needs the right to upload at the new place. */
  update(
    actor: Actor,
    client: ClientInfo,
    id: number,
    fields: DatasetFields,
  ): Promise<void> {
    return this.access
      .forDataset(
        actor,
        client,
        id,
        'gis_file.UPDATE',
        async (tx, dataset) => {
          this.requireUploaded(dataset);
          const node = await this.node(tx, fields.nodeCd);
          // The file as it would be after the change must still be one the caller may change, and may place there.
          const after = { ...dataset, nodeCd: node.cd };
          const checks: GisPermission[] =
            node.cd === dataset.nodeCd
              ? ['gis_file.UPDATE']
              : ['gis_file.UPDATE', 'gis_file.CREATE'];
          for (const permission of checks) {
            const decision = await this.access.decide(
              tx,
              client,
              permission,
              after,
            );
            if (!decision.allowed) {
              throw new ForbiddenException(
                await this.access.refusalMessage(tx, decision),
              );
            }
          }
          await tx.execute(sql`
            UPDATE gis.datasets SET name = ${fields.name}, description = ${fields.description}, scheme_cd = ${node.cd},
                   updated_by = ${actor.userId}, updated_at = now()
             WHERE dataset_id = ${id}`);
          await this.setVillages(tx, id, fields.villageIds);
          // A file with one layer shows that layer under the file's name.
          await tx.execute(sql`
            UPDATE gis.layers SET name = ${fields.name}
             WHERE dataset_id = ${id} AND is_live AND name = ${dataset.name}
               AND (SELECT count(*) FROM gis.layers WHERE dataset_id = ${id} AND is_live) = 1`);
          await this.access.event(
            client,
            actor,
            'DATA',
            'GIS_FILE_UPDATED',
            'SUCCESS',
            {
              datasetId: id,
              from: { name: dataset.name, nodeCd: dataset.nodeCd },
              to: {
                name: fields.name,
                nodeCd: node.cd,
                villageIds: fields.villageIds,
              },
            },
            tx,
          );
        },
        { lock: true },
      )
      .catch((error: unknown) => {
        throw isUniqueViolation(error)
          ? new ConflictException(NAME_TAKEN)
          : error;
      });
  }

  /**
   * The file leaves the map and the list at once. Its features and the stored originals are removed in the background;
   * the record of the file and of every upload (who, when, size, SHA-256) stays, as the audit trail needs it.
   */
  async remove(actor: Actor, client: ClientInfo, id: number): Promise<void> {
    await this.access.forDataset(
      actor,
      client,
      id,
      'gis_file.DELETE',
      async (tx, dataset) => {
        this.requireIdle(dataset);
        this.requireUploaded(dataset);
        await tx.execute(sql`
          UPDATE gis.datasets SET status = 'DELETED', deleted_by = ${actor.userId}, deleted_at = now(), updated_by = ${actor.userId}, updated_at = now()
           WHERE dataset_id = ${id}`);
        await tx.execute(
          sql`UPDATE gis.layers SET is_live = FALSE WHERE dataset_id = ${id} AND is_live`,
        );
        await this.access.event(
          client,
          actor,
          'DATA',
          'GIS_FILE_DELETED',
          'SUCCESS',
          { datasetId: id, name: dataset.name, version: dataset.version },
          tx,
        );
      },
      { lock: true },
    );
    await this.imports.enqueuePurge(id);
  }

  /**
   * Hands the import to the background worker, and waits a moment in case it is done almost at once (small files are).
   * Without a local file (a copy) the worker reads the original from the object store.
   */
  async handOver(
    id: number,
    importId: number,
    file: ReceivedFile | null,
  ): Promise<Queued> {
    const settled = this.imports.settled(importId, QUICK_IMPORT_MS);
    // The import takes the uploaded file over (it is moved, so the clean-up of the upload directory does not touch it).
    const kept = join(this.tmp, `handover-${importId}-${randomUUID()}`);
    const local = file
      ? await rename(file.path, kept).then(
          () => kept,
          () => undefined,
        )
      : undefined;
    await this.imports.enqueue(importId, local);
    return { id, importId, settled: await settled };
  }

  /**
   * A scheme's "Surveyor-added plots" (source SURVEY) is made by the surveys and holds their plots: it is not moved,
   * renamed or deleted on this screen, and has no uploaded original.
   */
  private requireUploaded(dataset: DatasetRow): void {
    if (dataset.sourceFormat === 'SURVEY') {
      throw new BadRequestException(
        'This file is made by surveys and holds their plots: it cannot be edited or deleted',
      );
    }
    if (dataset.nodeCd < 0) {
      throw new BadRequestException(
        'This is the file of a village: replace or delete it on the Villages screen',
      );
    }
  }

  private requireIdle(dataset: DatasetRow): void {
    if (dataset.status === 'PROCESSING') {
      throw new ConflictException(
        'This file is still being processed. Wait until it has finished',
      );
    }
  }

  private proposed(actor: Actor, nodeCd: number) {
    return {
      nodeCd,
      status: 'PROCESSING',
      sourceFormat: null,
      createdBy: actor.userId,
    };
  }

  private storageKey(
    datasetId: number,
    version: number,
    checked: CheckedUpload,
  ): string {
    return `gis/originals/${datasetId}/v${version}-${randomUUID()}.${checked.extension}`;
  }

  private fileDetail(
    datasetId: number,
    importId: number,
    name: string,
    file: ReceivedFile,
    checked: CheckedUpload,
  ) {
    return {
      datasetId,
      importId,
      name,
      fileName: file.fileName,
      bytes: file.size,
      sha256: file.sha256.toString('hex'),
      format: checked.format,
    };
  }

  /** The import row, then the original into the object store. Both inside the caller's transaction: a failed store rolls the row back. */
  private async addImport(
    tx: Tx,
    actor: Actor,
    datasetId: number,
    version: number,
    checked: CheckedUpload,
    file: ReceivedFile,
    key: string,
  ): Promise<number> {
    const { rows } = await tx.execute<{ id: number }>(sql`
      INSERT INTO gis.imports (dataset_id, version, source_format, original_filename, storage_key, file_size, file_sha256, source_entries, created_by)
      VALUES (${datasetId}, ${version}, ${checked.format}, ${file.fileName}, ${key}, ${file.size}, ${file.sha256}, ${JSON.stringify(checked.entries)}::jsonb, ${actor.userId})
      RETURNING import_id::int AS id`);
    await this.storage.put(key, file.path, file.size);
    return rows[0]!.id;
  }

  /** The file lies in exactly these villages afterwards. Each must be an active village. */
  private async setVillages(
    tx: Tx,
    datasetId: number,
    villageIds: number[],
  ): Promise<void> {
    const ids = sql`ARRAY[${sql.join(
      villageIds.map((id) => sql`${id}`),
      sql`, `,
    )}]::bigint[]`;
    const { rows } = await tx.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM gis.villages WHERE status = 'ACTIVE' AND village_id = ANY(${ids})`,
    );
    if (rows[0]!.n !== villageIds.length) {
      throw new BadRequestException('Choose the villages from the list');
    }
    await tx.execute(
      sql`DELETE FROM gis.dataset_villages WHERE dataset_id = ${datasetId} AND village_id <> ALL(${ids})`,
    );
    await tx.execute(
      sql`INSERT INTO gis.dataset_villages (dataset_id, village_id) SELECT ${datasetId}, unnest(${ids}) ON CONFLICT DO NOTHING`,
    );
  }

  /** An active node by its code, with the level it sits at (1-7, or 8 for a node that is only a leaf). */
  private async node(tx: Tx, cd: number): Promise<{ cd: number }> {
    const { rows } = await tx.execute<{
      level: number;
      zone: number | null;
    }>(sql`
      SELECT CASE ${cd}::int ${sql.raw(LEVELS.map((n) => `WHEN lvl${n}_cd THEN ${n}`).join(' '))} ELSE 8 END AS level, lvl2_cd AS zone
        FROM master.proj_hier
       WHERE status = 'ACTIVE' AND ${cd}::int IN (${sql.raw(LEVELS.map((n) => `lvl${n}_cd`).join(', '))}, leaf_cd)
       ORDER BY 1 LIMIT 1`);
    // A file always belongs to a project, and so to the zone above it.
    if (!rows[0] || rows[0].level < 3 || rows[0].zone === null) {
      throw new BadRequestException('Choose a zone and a scheme from the list');
    }
    return { cd };
  }

  private async permittedNodes(
    tx: Tx,
    permission: GisPermission,
  ): Promise<HierarchyNode[]> {
    const anchors = (
      await tx.execute<{ node_cd: number; scope: 'SELF' | 'SUBTREE' }>(
        sql`SELECT node_cd, scope FROM master.permission_anchors(${permission})`,
      )
    ).rows;
    if (anchors.length === 0) {
      return [];
    }
    const { rows } = await tx.execute<Record<string, string | number | null>>(
      sql`SELECT * FROM master.proj_hier WHERE status = 'ACTIVE' ORDER BY id`,
    );
    const nodes = new Map<number, HierarchyNode>();
    for (const row of rows) {
      const chain: { cd: number; name: string; level: number }[] =
        LEVELS.filter((n) => row[`lvl${n}_cd`] !== null).map((n) => ({
          cd: row[`lvl${n}_cd`] as number,
          name: row[`lvl${n}_value`] as string,
          level: n,
        }));
      const leaf = row['leaf_cd'] as number | null;
      if (leaf !== null && !chain.some((node) => node.cd === leaf)) {
        chain.push({ cd: leaf, name: row['leaf_value'] as string, level: 8 });
      }
      chain.forEach((node, index) => {
        const above = chain.slice(0, index + 1);
        const inScope = anchors.some((anchor) =>
          anchor.scope === 'SELF'
            ? anchor.node_cd === node.cd
            : above.some((ancestor) => ancestor.cd === anchor.node_cd),
        );
        if (inScope && !nodes.has(node.cd)) {
          nodes.set(node.cd, {
            cd: node.cd,
            level: node.level,
            name: node.name,
            path: above.map(({ name }) => name).join(' › '),
            parent: chain[index - 1]
              ? { cd: chain[index - 1]!.cd, name: chain[index - 1]!.name }
              : null,
          });
        }
      });
    }
    return [...nodes.values()].sort((a, b) => a.path.localeCompare(b.path));
  }
}
