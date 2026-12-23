import { rm } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../auth/services/admin-transaction.service.js';
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import type { Env } from '../../../config/env.js';
import { GisAccess } from '../../gis/services/gis-access.service.js';
import { StorageService } from '../../gis/services/storage.service.js';
import {
  type ReceivedFile,
  receiveUpload,
} from '../../gis/utils/receive-upload.js';
import type { PhotoFieldsDto } from '../dto/survey.dto.js';
import { featureTable } from '../../gis/services/layers.service.js';
import {
  type LayerPlace,
  layerPlace,
  mayRead,
  surveyPlace,
} from '../survey-place.js';
import { imageInfo } from '../image-info.js';
import { writeLog } from '../survey-log.js';

const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
/** Photos one person may hold that no survey has used yet. */
const MAX_UNSENT = 200;

/** Survey photos: uploaded on their own before Submit, stored in SeaweedFS, shown only to people who may see the survey. */
@Injectable()
export class PhotosService {
  private readonly tmp: string;

  constructor(
    private readonly access: GisAccess,
    private readonly storage: StorageService,
    config: ConfigService<Env, true>,
  ) {
    this.tmp = config.get('UPLOAD_TMP_DIR', { infer: true });
  }

  /**
   * Before a byte of the photo is stored: may this person survey this plot? Answers the plot's place. A photo of a new plot
   * outside every file names its scheme instead of a layer: it belongs to the scheme's "Surveyor-added plots" layer.
   */
  authorize(
    actor: Actor,
    client: ClientInfo,
    fields: PhotoFieldsDto,
  ): Promise<LayerPlace> {
    if (
      fields.layerId === undefined &&
      (fields.schemeCd === undefined || fields.featureId !== undefined)
    ) {
      throw new BadRequestException(
        'Name the layer (layerId), or for a new plot outside every file its scheme (schemeCd)',
      );
    }
    return this.access.tx(actor, client, async (tx) => {
      const place = await surveyPlace(tx, this.access, client, actor, fields);
      // Nothing is stored for a plot that is not on the map (never was, or joined into another), nor for a field that
      // is no photo field of the form.
      const { rows } = await tx.execute<{ plot: boolean; field: boolean }>(sql`
        SELECT ${fields.featureId === undefined}
                 OR (SELECT (f.feature_id IS NOT NULL OR s.current_geometry IS NOT NULL) AND s.gone_submission_id IS NULL
                       FROM (SELECT 1) one
                       LEFT JOIN ${featureTable(place.layerId)} f ON f.feature_id = ${fields.featureId ?? null}
                       LEFT JOIN survey.feature_state s ON s.layer_id = ${place.layerId} AND s.feature_id = ${fields.featureId ?? null}) AS plot,
               EXISTS (SELECT 1 FROM survey.forms fm CROSS JOIN LATERAL jsonb_array_elements(fm.fields) a
                        WHERE fm.status <> 'DRAFT' AND a ->> 'key' = ${fields.fieldKey} AND a ->> 'type' = 'PHOTO') AS field`);
      if (!rows[0]!.plot) throw new NotFoundException('Plot not found');
      if (!rows[0]!.field)
        throw new BadRequestException(
          'The survey form has no photo field with this key',
        );
      return place;
    });
  }

  /**
   * Removes the caller's photos uploaded for a survey the server refused: a refused survey leaves nothing stored. The app
   * uploads them again with the survey when it is sent again. Photos already joined to a survey are never touched. The
   * plot's history says why its uploaded photos are gone (REFUSED, with the server's answer).
   */
  async discardUnsent(
    actor: Actor,
    client: ClientInfo,
    uploadUuids: string[],
    reason: string,
  ): Promise<void> {
    if (uploadUuids.length === 0) return;
    const keys = await this.access.tx(actor, client, async (tx) => {
      const { rows } = await tx.execute<{
        key: string;
        layerId: number;
        featureId: number | null;
        schemeCd: number;
        photoId: number;
      }>(sql`
        DELETE FROM survey.photos
         WHERE upload_uuid = ANY(${`{${uploadUuids.join(',')}}`}::uuid[]) AND uploaded_by = ${actor.userId} AND submission_id IS NULL
        RETURNING storage_key AS key, layer_id::int AS "layerId", feature_id::float8 AS "featureId", scheme_cd AS "schemeCd",
                  photo_id::int AS "photoId"`);
      const plots = new Map<string, typeof rows>();
      for (const row of rows)
        plots.set(`${row.layerId}:${row.featureId}`, [
          ...(plots.get(`${row.layerId}:${row.featureId}`) ?? []),
          row,
        ]);
      for (const removed of plots.values()) {
        const { layerId, featureId, schemeCd } = removed[0]!;
        await writeLog(tx, client, actor, {
          event: 'REFUSED',
          schemeCd,
          layerId,
          featureId,
          reason: reason.slice(0, 2000),
          detail: { photosRemoved: removed.map((row) => row.photoId) },
        });
      }
      return rows.map((row) => row.key);
    });
    await Promise.all(keys.map((key) => this.storage.remove(key)));
  }

  receive(
    stream: Readable & { truncated?: boolean },
    fileName: string,
  ): Promise<ReceivedFile> {
    return receiveUpload(stream, fileName, this.tmp, MAX_PHOTO_BYTES);
  }

  /** Stores the photo and records it. Sending the same upload again answers with the photo already stored. */
  async store(
    actor: Actor,
    client: ClientInfo,
    fields: PhotoFieldsDto,
    place: LayerPlace,
    file: ReceivedFile,
  ) {
    let storedKey: string | null = null;
    try {
      const type = await imageInfo(file.path);
      if (!type)
        throw new BadRequestException(
          'A photo must be a JPEG, PNG or WebP image',
        );
      const sha256 = file.sha256.toString('hex');
      const key = `survey/${place.layerId}/${fields.uploadUuid}.${type.ext}`;
      return await this.access.tx(actor, client, async (tx) => {
        // The same upload sent twice at once is saved once: the second waits here, then finds the first.
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtext('survey-photo'), hashtext(${fields.uploadUuid}))`,
        );
        const { rows: seen } = await tx.execute<{
          id: number;
          uploadedBy: number;
          sha256: string;
        }>(sql`
          SELECT photo_id::int AS id, uploaded_by::int AS "uploadedBy", sha256 FROM survey.photos WHERE upload_uuid = ${fields.uploadUuid}::uuid`);
        if (seen[0]) {
          if (
            seen[0].uploadedBy !== actor.userId ||
            seen[0].sha256 !== sha256
          ) {
            throw new BadRequestException(
              'This photo id is already used for another photo',
            );
          }
          return { id: seen[0].id, duplicate: true };
        }
        const { rows: unsent } = await tx.execute<{ n: number }>(sql`
          SELECT count(*)::int AS n FROM survey.photos WHERE uploaded_by = ${actor.userId} AND submission_id IS NULL`);
        if (unsent[0]!.n >= MAX_UNSENT)
          throw new BadRequestException(
            'Too many photos are waiting to be sent with a survey. Submit or discard some',
          );
        await this.storage.put(key, file.path, file.size);
        storedKey = key;
        // The place and heading the camera wrote into the file win over what the phone says; the phone's values are only a fallback.
        const lat = type.gps?.lat ?? fields.lat;
        const lon = type.gps?.lon ?? fields.lon;
        const bearing = type.gps?.bearing ?? fields.bearing ?? null;
        const location =
          lat !== undefined && lon !== undefined
            ? sql`ST_SetSRID(ST_MakePoint(${lon}, ${lat}), 4326)`
            : sql`NULL::geometry`;
        const { rows } = await tx.execute<{ id: number }>(sql`
          INSERT INTO survey.photos (upload_uuid, layer_id, feature_id, scheme_cd, field_key, storage_key, mime_type, size_bytes, sha256, width_px, height_px,
                                     taken_at, capture_location, bearing_deg, uploaded_by, session_id, device_id)
          SELECT ${fields.uploadUuid}::uuid, ${place.layerId}, ${fields.featureId ?? null}::bigint, ${place.schemeCd}, ${fields.fieldKey},
                 ${key}, ${type.mime}, ${file.size}, ${sha256}, ${type.width}::int, ${type.height}::int, ${fields.takenAt ?? null}::timestamptz, ${location},
                 ${bearing}::real, ${actor.userId}, ${actor.sessionId}::uuid, si.device_id
            FROM (SELECT 1) one LEFT JOIN survey.session_info() si ON TRUE
          RETURNING photo_id::int AS id`);
        await writeLog(tx, client, actor, {
          event: 'PHOTO_UPLOADED',
          schemeCd: place.schemeCd,
          layerId: place.layerId,
          featureId: fields.featureId ?? null,
          detail: {
            photoId: rows[0]!.id,
            field: fields.fieldKey,
            size: file.size,
            sha256,
          },
        });
        return { id: rows[0]!.id, duplicate: false };
      });
    } catch (error) {
      // The file went into the store but the photo was not recorded: nothing would ever point at it.
      if (storedKey)
        await this.storage.remove(storedKey).catch(() => undefined);
      throw error;
    } finally {
      await rm(file.dir, { recursive: true, force: true });
    }
  }

  /** A photo, for someone who may see surveys at its plot's place (or the surveyor's own photo not yet submitted). */
  async open(
    actor: Actor,
    client: ClientInfo,
    id: number,
  ): Promise<{ stream: Readable; mime: string; size: number }> {
    const photo = await this.access.tx(actor, client, async (tx) => {
      const { rows } = await tx.execute<{
        key: string;
        mime: string;
        size: number;
        layerId: number;
        uploadedBy: number;
        submitted: boolean;
      }>(sql`
        SELECT storage_key AS key, mime_type AS mime, size_bytes AS size, layer_id::int AS "layerId",
               uploaded_by::int AS "uploadedBy", submission_id IS NOT NULL AS submitted
          FROM survey.photos WHERE photo_id = ${id}`);
      const row = rows[0];
      if (!row) throw new NotFoundException('Photo not found');
      const place = await layerPlace(tx, row.layerId);
      const allowed = row.submitted
        ? await mayRead(
            this.access,
            tx,
            client,
            actor,
            place.nodeCd,
            row.uploadedBy,
          )
        : row.uploadedBy === actor.userId;
      if (!allowed) throw new NotFoundException('Photo not found');
      return row;
    });
    return {
      stream: await this.storage.get(photo.key),
      mime: photo.mime,
      size: photo.size,
    };
  }
}
