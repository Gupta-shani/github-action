import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { sql } from 'drizzle-orm';
import type { Env } from '../../config/env.js';
import { DB, type Database } from '../../db/db.module.js';
import type { ClientInfo } from '../auth/decorators/client-info.js';
import {
  type Actor,
  AdminTransaction,
} from '../auth/services/admin-transaction.service.js';
import { StorageService } from '../gis/services/storage.service.js';
import {
  type ReceivedFile,
  receiveUpload,
} from '../gis/utils/receive-upload.js';
import { imageInfo } from '../survey/image-info.js';
import type { BrandingNamesDto } from './branding.dto.js';

/** The two pictures, each with its own limits (see migration 49). */
export type Picture = 'logo' | 'background';
const LIMITS: Record<
  Picture,
  {
    bytes: number;
    types: string[];
    check: (w: number, h: number) => string | null;
  }
> = {
  logo: {
    bytes: 1024 * 1024,
    types: ['image/png', 'image/jpeg', 'image/webp'],
    check: (w, h) =>
      Math.min(w, h) < 64 ? 'The logo must be at least 64 × 64 pixels' : null,
  },
  background: {
    bytes: 3 * 1024 * 1024,
    types: ['image/jpeg', 'image/webp'],
    check: (w) =>
      w < 1280 ? 'The background must be at least 1280 pixels wide' : null,
  },
};
const TYPE_WORDS: Record<Picture, string> = {
  logo: 'PNG, JPEG or WebP',
  background: 'JPEG or WebP',
};

/** What every page reads (also before sign-in): the names, and a version per picture (null = the built-in default). */
export interface Branding {
  portalName: string | null;
  portalNameHi: string | null;
  authorityName: string | null;
  authorityNameHi: string | null;
  logo: string | null;
  background: string | null;
}

/** Each name and its column. */
const NAME_COLUMNS = {
  portalName: 'portal_name',
  portalNameHi: 'portal_name_hi',
  authorityName: 'authority_name',
  authorityNameHi: 'authority_name_hi',
} as const satisfies Record<keyof BrandingNamesDto, string>;

const VERSION = (key: string) =>
  sql.raw(
    `CASE WHEN ${key}_key IS NOT NULL THEN (extract(epoch FROM updated_at) * 1000)::bigint::text END`,
  );

/** Master data -> Portal branding. Read by everyone; changed only with portal_branding.UPDATE at the top of the hierarchy. */
@Injectable()
export class BrandingService {
  private readonly tmp: string;

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly admin: AdminTransaction,
    private readonly storage: StorageService,
    config: ConfigService<Env, true>,
  ) {
    this.tmp = config.get('UPLOAD_TMP_DIR', { infer: true });
  }

  async get(): Promise<Branding> {
    const { rows } = await this.db.execute<
      Branding & Record<string, unknown>
    >(sql`
      SELECT portal_name AS "portalName", portal_name_hi AS "portalNameHi", authority_name AS "authorityName",
             authority_name_hi AS "authorityNameHi", ${VERSION('logo')} AS logo, ${VERSION('background')} AS background
        FROM master.portal_branding WHERE id = 1`);
    return (
      rows[0] ?? {
        portalName: null,
        portalNameHi: null,
        authorityName: null,
        authorityNameHi: null,
        logo: null,
        background: null,
      }
    );
  }

  /** Changes only the names sent: one left out keeps its value; one sent empty (null) goes back to the default. */
  async saveNames(
    actor: Actor,
    client: ClientInfo,
    dto: BrandingNamesDto,
  ): Promise<Branding> {
    const sent = (
      Object.keys(NAME_COLUMNS) as (keyof BrandingNamesDto)[]
    ).filter((name) => dto[name] !== undefined);
    await this.admin.run(
      actor,
      client,
      'portal_branding.UPDATE',
      async (tx) => {
        await tx.execute(sql`
        UPDATE master.portal_branding
           SET ${sql.join([...sent.map((name) => sql`${sql.raw(NAME_COLUMNS[name])} = ${dto[name]}`), sql`updated_by = ${actor.userId}, updated_at = now()`], sql`, `)}
         WHERE id = 1`);
        await this.admin.record(tx, actor, client, 'BRANDING_NAMES_CHANGED', {
          names: sent,
        });
      },
    );
    return this.get();
  }

  receive(
    picture: Picture,
    stream: Readable & { truncated?: boolean },
    fileName: string,
  ): Promise<ReceivedFile> {
    return receiveUpload(stream, fileName, this.tmp, LIMITS[picture].bytes);
  }

  /** The permission is checked before the file is read (multipart: the fields come first, then the picture). */
  authorize(actor: Actor, client: ClientInfo): Promise<void> {
    return this.admin.run(
      actor,
      client,
      'portal_branding.UPDATE',
      async () => undefined,
    );
  }

  /**
   * A new logo or background, told by its bytes (never its name). The new file is stored first; the old one is removed only
   * after the row points at the new one, so a failure leaves the old picture in place.
   */
  async setPicture(
    actor: Actor,
    client: ClientInfo,
    picture: Picture,
    file: ReceivedFile,
  ): Promise<Branding> {
    let stored: string | null = null;
    try {
      const limit = LIMITS[picture];
      const type = await imageInfo(file.path);
      if (!type || !limit.types.includes(type.mime)) {
        throw new BadRequestException(
          `The ${picture} must be a ${TYPE_WORDS[picture]} picture`,
        );
      }
      const problem =
        type.width !== null && type.height !== null
          ? limit.check(type.width, type.height)
          : null;
      if (problem) throw new BadRequestException(problem);
      const key = `branding/${picture}-${randomUUID()}.${type.ext}`;
      await this.storage.put(key, file.path, file.size);
      stored = key;
      const old = await this.admin.run(
        actor,
        client,
        'portal_branding.UPDATE',
        async (tx) => {
          const { rows } = await tx.execute<{ key: string | null }>(sql`
          SELECT ${sql.raw(`${picture}_key`)} AS key FROM master.portal_branding WHERE id = 1 FOR UPDATE`);
          await tx.execute(sql`
          UPDATE master.portal_branding
             SET ${sql.raw(`${picture}_key`)} = ${key}, ${sql.raw(`${picture}_mime`)} = ${type.mime}, ${sql.raw(`${picture}_size`)} = ${file.size},
                 updated_by = ${actor.userId}, updated_at = now()
           WHERE id = 1`);
          await this.admin.record(
            tx,
            actor,
            client,
            'BRANDING_PICTURE_CHANGED',
            {
              picture,
              size: file.size,
              mime: type.mime,
              width: type.width,
              height: type.height,
              sha256: file.sha256.toString('hex'),
            },
          );
          return rows[0]?.key ?? null;
        },
      );
      stored = null;
      if (old) await this.storage.remove(old).catch(() => undefined);
      return this.get();
    } finally {
      if (stored) await this.storage.remove(stored).catch(() => undefined);
      await rm(file.dir, { recursive: true, force: true });
    }
  }

  /** Back to the built-in default. */
  async removePicture(
    actor: Actor,
    client: ClientInfo,
    picture: Picture,
  ): Promise<Branding> {
    const old = await this.admin.run(
      actor,
      client,
      'portal_branding.UPDATE',
      async (tx) => {
        const { rows } = await tx.execute<{ key: string | null }>(sql`
        SELECT ${sql.raw(`${picture}_key`)} AS key FROM master.portal_branding WHERE id = 1 FOR UPDATE`);
        if (!rows[0]?.key)
          throw new NotFoundException(`The ${picture} is already the default`);
        await tx.execute(sql`
        UPDATE master.portal_branding
           SET ${sql.raw(`${picture}_key`)} = NULL, ${sql.raw(`${picture}_mime`)} = NULL, ${sql.raw(`${picture}_size`)} = NULL,
               updated_by = ${actor.userId}, updated_at = now()
         WHERE id = 1`);
        await this.admin.record(tx, actor, client, 'BRANDING_PICTURE_REMOVED', {
          picture,
        });
        return rows[0].key;
      },
    );
    await this.storage.remove(old).catch(() => undefined);
    return this.get();
  }

  /** A picture for any page (the sign-in page too): read without a session. */
  async open(
    picture: Picture,
  ): Promise<{ stream: Readable; mime: string; size: number }> {
    const { rows } = await this.db.execute<{
      key: string | null;
      mime: string | null;
      size: number | null;
    }>(sql`
      SELECT ${sql.raw(`${picture}_key`)} AS key, ${sql.raw(`${picture}_mime`)} AS mime, ${sql.raw(`${picture}_size`)} AS size
        FROM master.portal_branding WHERE id = 1`);
    const row = rows[0];
    if (!row?.key || !row.mime || !row.size)
      throw new NotFoundException(`No ${picture} is set`);
    return {
      stream: await this.storage.get(row.key),
      mime: row.mime,
      size: row.size,
    };
  }
}
