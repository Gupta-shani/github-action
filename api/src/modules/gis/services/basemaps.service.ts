import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../auth/services/admin-transaction.service.js';
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import { APP_DB, type Database } from '../../../db/db.module.js';
import type { BasemapDto } from '../dto/basemap.dto.js';
import { GisAccess } from './gis-access.service.js';
import {
  type ListQuery,
  type Page,
  matches,
  paged,
} from '../../users/list-page.js';

const COLUMNS = sql.raw(
  `basemap_id::int AS id, code, name, kind, url, overlay_url AS "overlayUrl", attribution, category, tile_size AS "tileSize",
   max_zoom AS "maxZoom", encoding, is_default AS "isDefault", is_active AS "isActive", sort_order AS "sortOrder"`,
);

const isUniqueViolation = (error: unknown): boolean =>
  [error, (error as { cause?: unknown })?.cause].some(
    (e) => (e as { code?: string } | null)?.code === '23505',
  );

/** The background maps the map offers. They are rows an administrator manages, not code. */
@Injectable()
export class BasemapsService {
  constructor(
    @Inject(APP_DB) private readonly db: Database,
    private readonly access: GisAccess,
  ) {}

  /** The active ones, for the map of any signed-in user. */
  async list() {
    const { rows } = await this.db.execute(
      sql`SELECT ${COLUMNS} FROM gis.basemaps WHERE is_active ORDER BY sort_order, basemap_id`,
    );
    return rows;
  }

  /** Every one, for the management screen. */
  listAll(
    actor: Actor,
    client: ClientInfo,
    q: ListQuery,
  ): Promise<Page<Record<string, unknown>>> {
    return this.access.forAdmin(actor, client, 'gis_basemap.UPDATE', (tx) =>
      paged(
        tx,
        sql`SELECT ${COLUMNS}`,
        sql`FROM gis.basemaps WHERE ${matches(q.q, sql`name`, sql`code`, sql`url`, sql`attribution`, sql`category`, sql`kind`)}`,
        sql`sort_order DESC, basemap_id DESC`,
        q,
      ),
    );
  }

  /** Every code in use and the highest order, for a new basemap's code and order. */
  taken(
    actor: Actor,
    client: ClientInfo,
  ): Promise<{ codes: string[]; maxOrder: number }> {
    return this.access.forAdmin(
      actor,
      client,
      'gis_basemap.UPDATE',
      async (tx) => {
        const { rows } = await tx.execute<{
          codes: string[];
          maxOrder: number;
        }>(
          sql`SELECT COALESCE(array_agg(code ORDER BY code), '{}') AS codes, COALESCE(max(sort_order), 0)::int AS "maxOrder" FROM gis.basemaps`,
        );
        return rows[0]!;
      },
    );
  }

  /** Adds a basemap (no id) or changes one. The code names it for good: it is what a person's remembered choice points at. */
  save(
    actor: Actor,
    client: ClientInfo,
    id: number | undefined,
    dto: BasemapDto,
  ): Promise<{ id: number }> {
    // An address must say where the tile numbers go, or the map would ask for the same picture everywhere.
    for (const url of [dto.url, ...(dto.overlayUrl ? [dto.overlayUrl] : [])]) {
      const missing = ['{z}', '{x}', '{y}'].filter(
        (placeholder) => !url.includes(placeholder),
      );
      if (missing.length > 0) {
        throw new BadRequestException(
          `The address must contain ${missing.join(', ')}`,
        );
      }
    }
    const usable = dto.isActive && dto.kind !== 'TERRAIN';
    const makeDefault = dto.isDefault && usable;
    const encoding =
      dto.kind === 'TERRAIN' ? (dto.encoding ?? 'terrarium') : null;
    return this.access
      .forAdmin(actor, client, 'gis_basemap.UPDATE', async (tx) => {
        if (id !== undefined) {
          const { rows } = await tx.execute<{ isDefault: boolean }>(
            sql`SELECT is_default AS "isDefault" FROM gis.basemaps WHERE basemap_id = ${id} FOR UPDATE`,
          );
          if (!rows[0]) {
            throw new NotFoundException('Basemap not found');
          }
          if (rows[0].isDefault && !makeDefault) {
            throw new ConflictException(
              'This is the default basemap. Make another one the default first',
            );
          }
        }
        if (makeDefault) {
          // One default at a time.
          await tx.execute(
            sql`UPDATE gis.basemaps SET is_default = FALSE WHERE is_default AND basemap_id IS DISTINCT FROM ${id ?? null}`,
          );
        }
        const saved = id
          ? await tx.execute<{ id: number }>(sql`
              UPDATE gis.basemaps
                 SET name = ${dto.name}, kind = ${dto.kind}, url = ${dto.url}, overlay_url = ${dto.overlayUrl || null}, attribution = ${dto.attribution},
                     category = ${dto.category}, tile_size = ${dto.tileSize}, max_zoom = ${dto.maxZoom}, encoding = ${encoding},
                     is_default = ${makeDefault}, is_active = ${dto.isActive}, sort_order = ${dto.sortOrder}
               WHERE basemap_id = ${id} RETURNING basemap_id::int AS id`)
          : await tx.execute<{ id: number }>(sql`
              INSERT INTO gis.basemaps (code, name, kind, url, overlay_url, attribution, category, tile_size, max_zoom, encoding, is_default, is_active, sort_order)
              VALUES (${dto.code}, ${dto.name}, ${dto.kind}, ${dto.url}, ${dto.overlayUrl || null}, ${dto.attribution}, ${dto.category}, ${dto.tileSize},
                      ${dto.maxZoom}, ${encoding}, ${makeDefault}, ${dto.isActive}, ${dto.sortOrder})
              RETURNING basemap_id::int AS id`);
        await this.access.event(
          client,
          actor,
          'ADMIN',
          id ? 'BASEMAP_UPDATED' : 'BASEMAP_CREATED',
          'SUCCESS',
          {
            basemapId: saved.rows[0]!.id,
            code: dto.code,
            name: dto.name,
            url: dto.url,
          },
          tx,
        );
        return saved.rows[0]!;
      })
      .catch((error: unknown) => {
        throw isUniqueViolation(error)
          ? new ConflictException('A basemap with this code already exists')
          : error;
      });
  }

  remove(actor: Actor, client: ClientInfo, id: number): Promise<void> {
    return this.access.forAdmin(
      actor,
      client,
      'gis_basemap.UPDATE',
      async (tx) => {
        const { rows } = await tx.execute<{ code: string; isDefault: boolean }>(
          sql`SELECT code, is_default AS "isDefault" FROM gis.basemaps WHERE basemap_id = ${id} FOR UPDATE`,
        );
        if (!rows[0]) {
          throw new NotFoundException('Basemap not found');
        }
        if (rows[0].isDefault) {
          throw new ConflictException(
            'This is the default basemap. Make another one the default first',
          );
        }
        await tx.execute(
          sql`DELETE FROM gis.basemaps WHERE basemap_id = ${id}`,
        );
        await this.access.event(
          client,
          actor,
          'ADMIN',
          'BASEMAP_DELETED',
          'SUCCESS',
          { basemapId: id, code: rows[0].code },
          tx,
        );
      },
    );
  }
}
