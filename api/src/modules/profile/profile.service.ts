import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { eq, sql } from 'drizzle-orm';
import type { Env } from '../../config/env.js';
import { DB, type Database } from '../../db/db.module.js';
import { users } from '../../db/schema.js';
import type { ClientInfo } from '../auth/decorators/client-info.js';
import type { Actor } from '../auth/services/admin-transaction.service.js';
import {
  isUniqueViolation,
  uniqueMessage,
} from '../auth/services/admin-transaction.service.js';
import { AuthAudit, type Tx } from '../auth/services/auth-audit.service.js';
import { ASSIGNMENT_COLUMNS } from '../auth/utils/assignment.js';
import { StorageService } from '../gis/services/storage.service.js';
import {
  type ReceivedFile,
  receiveUpload,
} from '../gis/utils/receive-upload.js';
import { imageInfo } from '../survey/image-info.js';
import type { ProfileFieldsDto } from './dto/profile.dto.js';

/** A profile photo is shown small: 2 MB is plenty, and keeps the store and the page light. */
export const MAX_PROFILE_PHOTO_BYTES = 2 * 1024 * 1024;
/** Very large or tiny pictures are refused: what a phone or camera takes is far inside these. */
const MIN_SIDE = 64;
const MAX_SIDE = 8000;

export interface Profile {
  username: string;
  employeeCode: string | null;
  fullName: string;
  email: string | null;
  mobile: string | null;
  designation: string | null;
  /** When the photo last changed (milliseconds, as text), so the page fetches it again only after a change; null = none. */
  photo: string | null;
  /** The roles in force now, with where each one applies (null: every place of the user). */
  roles: { roleName: string; nodeName: string | null }[];
}

/** My profile: what a signed-in user sees and changes about themselves. Every change is audited and goes to the change log. */
@Injectable()
export class ProfileService {
  private readonly tmp: string;

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuthAudit,
    private readonly storage: StorageService,
    config: ConfigService<Env, true>,
  ) {
    this.tmp = config.get('UPLOAD_TMP_DIR', { infer: true });
  }

  async get(actor: Actor): Promise<Profile> {
    const { rows } = await this.db.execute<
      Profile & Record<string, unknown>
    >(sql`
      SELECT u.username, u.employee_code AS "employeeCode", u.full_name AS "fullName", u.email, u.mobile, u.designation,
             CASE WHEN u.photo_key IS NOT NULL THEN (extract(epoch FROM u.photo_updated_at) * 1000)::bigint::text END AS photo,
             COALESCE((SELECT json_agg(json_build_object('roleName', x."roleName", 'nodeName', x."nodeName") ORDER BY x."roleName")
                         FROM (SELECT ${ASSIGNMENT_COLUMNS} FROM master.role_assignments ra JOIN master.roles r ON r.role_id = ra.role_id
                                WHERE ra.user_id = u.user_id AND ra.valid_during @> now()) x), '[]') AS roles
        FROM auth.users u
       WHERE u.user_id = ${actor.userId} AND u.status = 'ACTIVE'`);
    if (!rows[0]) throw new UnauthorizedException();
    return rows[0];
  }

  /** Name, email and designation. Username, employee code, roles and status stay with the administrators. */
  async update(
    actor: Actor,
    client: ClientInfo,
    dto: ProfileFieldsDto,
  ): Promise<Profile> {
    await this.change(actor, client, 'PROFILE_UPDATED', async (tx) => {
      const [before] = await tx
        .select({
          fullName: users.fullName,
          email: users.email,
          designation: users.designation,
        })
        .from(users)
        .where(eq(users.userId, actor.userId))
        .for('update');
      const after = {
        fullName: dto.fullName,
        email: dto.email ?? null,
        designation: dto.designation,
      };
      await tx.update(users).set(after).where(eq(users.userId, actor.userId));
      // Which fields changed; the values themselves are in the change log.
      return {
        changed: Object.keys(after).filter(
          (key) =>
            before?.[key as keyof typeof after] !==
            after[key as keyof typeof after],
        ),
      };
    });
    return this.get(actor);
  }

  /** Reads the uploaded picture into a private temporary folder, at most 2 MB. */
  receive(
    stream: Readable & { truncated?: boolean },
    fileName: string,
  ): Promise<ReceivedFile> {
    return receiveUpload(stream, fileName, this.tmp, MAX_PROFILE_PHOTO_BYTES);
  }

  /**
   * A new profile photo: a JPEG, PNG or WebP picture (told by its bytes, never its name). The new one is stored first; the
   * old one is removed only after the row points at the new one, so a failure leaves the old photo in place.
   */
  async setPhoto(
    actor: Actor,
    client: ClientInfo,
    file: ReceivedFile,
  ): Promise<{ photo: string }> {
    let stored: string | null = null;
    try {
      const type = await imageInfo(file.path);
      if (!type)
        throw new BadRequestException(
          'The photo must be a JPEG, PNG or WebP picture',
        );
      if (
        type.width !== null &&
        type.height !== null &&
        (Math.min(type.width, type.height) < MIN_SIDE ||
          Math.max(type.width, type.height) > MAX_SIDE)
      ) {
        throw new BadRequestException(
          `The photo must be between ${MIN_SIDE} and ${MAX_SIDE} pixels on each side`,
        );
      }
      const key = `profile/${actor.userId}/${randomUUID()}.${type.ext}`;
      await this.storage.put(key, file.path, file.size);
      stored = key;
      const old = await this.change(
        actor,
        client,
        'PROFILE_PHOTO_CHANGED',
        async (tx) => {
          const [before] = await tx
            .select({ key: users.photoKey })
            .from(users)
            .where(eq(users.userId, actor.userId))
            .for('update');
          await tx
            .update(users)
            .set({
              photoKey: key,
              photoMime: type.mime,
              photoSize: file.size,
              photoUpdatedAt: sql`now()`,
            })
            .where(eq(users.userId, actor.userId));
          return {
            size: file.size,
            mime: type.mime,
            width: type.width,
            height: type.height,
            sha256: file.sha256.toString('hex'),
            replaced: !!before?.key,
            oldKey: before?.key ?? null,
          };
        },
      );
      stored = null;
      if (old.oldKey)
        await this.storage.remove(old.oldKey).catch(() => undefined);
      return { photo: (await this.get(actor)).photo! };
    } finally {
      // Stored but never recorded: nothing would point at it.
      if (stored) await this.storage.remove(stored).catch(() => undefined);
      await rm(file.dir, { recursive: true, force: true });
    }
  }

  async removePhoto(actor: Actor, client: ClientInfo): Promise<void> {
    const { oldKey } = await this.change(
      actor,
      client,
      'PROFILE_PHOTO_REMOVED',
      async (tx) => {
        const [before] = await tx
          .select({ key: users.photoKey })
          .from(users)
          .where(eq(users.userId, actor.userId))
          .for('update');
        if (!before?.key)
          throw new NotFoundException('You have no profile photo');
        await tx
          .update(users)
          .set({
            photoKey: null,
            photoMime: null,
            photoSize: null,
            photoUpdatedAt: sql`now()`,
          })
          .where(eq(users.userId, actor.userId));
        return { oldKey: before.key };
      },
    );
    await this.storage.remove(oldKey).catch(() => undefined);
  }

  /** The signed-in user's own photo. */
  async photo(
    actor: Actor,
  ): Promise<{ stream: Readable; mime: string; size: number }> {
    const [row] = await this.db
      .select({
        key: users.photoKey,
        mime: users.photoMime,
        size: users.photoSize,
      })
      .from(users)
      .where(eq(users.userId, actor.userId));
    if (!row?.key || !row.mime || !row.size)
      throw new NotFoundException('You have no profile photo');
    return {
      stream: await this.storage.get(row.key),
      mime: row.mime,
      size: row.size,
    };
  }

  /**
   * One change of the user's own row: tied to the session (begin_request, so the change log names who), with its audit
   * event in the same transaction. The detail of the event is what `work` answers (without any internal store key).
   */
  private async change<T extends object>(
    actor: Actor,
    client: ClientInfo,
    event: string,
    work: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.audit.transaction(client, actor.userId, async (tx) => {
        await tx.execute(
          sql`SELECT master.begin_request(${actor.sessionId}::uuid, ${client.requestId}::uuid)`,
        );
        const done = await work(tx);
        const { oldKey: _oldKey, ...detail } = done as T & { oldKey?: unknown };
        await this.audit.record(
          client,
          event,
          'SUCCESS',
          { userId: actor.userId, sessionId: actor.sessionId, detail },
          tx,
        );
        return done;
      });
    } catch (error) {
      if (isUniqueViolation(error))
        throw new ConflictException(uniqueMessage(error));
      throw error;
    }
  }
}
