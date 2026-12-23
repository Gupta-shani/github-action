import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import {
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import type { Env } from '../../../config/env.js';
import { DB, type Database } from '../../../db/db.module.js';
import { sessionClients, sessions, users } from '../../../db/schema.js';
import { REDIS } from '../../../redis/redis.module.js';
import { AccessService } from './access.service.js';
import { AuthAudit, type Tx } from './auth-audit.service.js';
import { PLACES, SESSION_PLACE, type Assignment } from '../utils/assignment.js';
import type { ClientInfo } from '../decorators/client-info.js';
import type { DeviceDto } from '../dto/device.dto.js';
import { deriveKey } from '../utils/keys.js';
import { sessionClient } from '../utils/session-client.js';

/** What the page is told about its session. The session token itself only ever travels in an httpOnly cookie. */
export interface SessionView {
  /** Sent back in the X-CSRF-Token header on every request that changes something. */
  csrfToken: string;
  /** photo: when the profile photo last changed (it is fetched again after a change); null = no photo. */
  user: { fullName: string; photo: string | null };
  assignment: Assignment;
  /** The one place (Access management) the session is limited to; null = every place of the user. */
  placeId: number | null;
  permissions: string[];
}

/** Who the session belongs to, its role and its place, while that role (and place, if it has one) is in force. */
type Current = Omit<SessionView, 'csrfToken' | 'permissions'>;

/** The session a switch of role or place replaces, and the place the new one works in. */
export interface SwitchFrom {
  sessionId: string;
  placeId: number | null;
}

export type Channel = 'WEB' | 'MOBILE';

/** What the mobile app holds: a short-lived access token for every call, and a refresh token to get the next pair. */
export interface MobileTokens {
  accessToken: string;
  accessExpiresIn: number;
  refreshToken: string;
  refreshExpiresIn: number;
}

/**
 * A new session. WEB: the token goes into the cookie, the rest into the response body. MOBILE: the token is the refresh
 * token, and an access token comes with it.
 */
export type Granted = SessionView & { sessionToken: string } & Partial<
    Pick<MobileTokens, 'accessToken' | 'accessExpiresIn'>
  >;

const IDLE_SLIDE_INTERVAL_SECONDS = 60;

const sha256 = (value: string): Buffer =>
  createHash('sha256').update(value).digest();

/** What Redis holds for a live session, under a key made from the hash of its token (web) or access token (mobile). */
interface Remembered {
  sessionId: string;
  userId: number;
  absoluteAt: number;
  /** Absent in entries written before the mobile app existed: those are web sessions. */
  channel?: Channel;
}
const cacheKey = (hash: Buffer): string => `sess:${hash.toString('hex')}`;
/** A mobile access token, and the one access token each mobile session has at a time (so it can be withdrawn). */
const accessKey = (hash: Buffer): string => `macc:${hash.toString('hex')}`;
const accessOfSession = (sessionId: string): string => `macc-of:${sessionId}`;

/** How long after a rotation the replaced refresh token may be sent again (a lost answer, a double send) without harm. */
const REFRESH_RETRY_SECONDS = 10;
/** The pair a rotation answered, kept for a retry of the token it replaced. */
interface Issued {
  deviceId: string;
  accessToken: string;
  accessUntil: number;
  refreshToken: string;
  refreshUntil: number;
}
const retryKey = (hash: Buffer): string => `mretry:${hash.toString('hex')}`;
/**
 * Sealed (AES-256-GCM) with a key made from the replaced refresh token, which only the app (or a thief) holds: Redis
 * never holds a usable token, and a retry can open it only by presenting that token.
 */
function seal(token: string, issued: Issued): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv(
    'aes-256-gcm',
    deriveKey(token, 'mobile-refresh-retry'),
    iv,
  );
  const body = Buffer.concat([
    cipher.update(JSON.stringify(issued)),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}
function unseal(token: string, sealed: string): Issued | null {
  try {
    const raw = Buffer.from(sealed, 'base64');
    const decipher = createDecipheriv(
      'aes-256-gcm',
      deriveKey(token, 'mobile-refresh-retry'),
      raw.subarray(0, 12),
    );
    decipher.setAuthTag(raw.subarray(12, 28));
    return JSON.parse(
      Buffer.concat([
        decipher.update(raw.subarray(28)),
        decipher.final(),
      ]).toString(),
    ) as Issued;
  } catch {
    return null;
  }
}
const secondsUntil = (at: number): number =>
  Math.max(0, Math.floor((at - Date.now()) / 1000));

const isLive = (now: Date) =>
  and(
    isNull(sessions.revokedAt),
    gt(sessions.idleExpiresAt, now),
    gt(sessions.absoluteExpiresAt, now),
  );

/** Creates, renews and ends sessions. Every outcome is audited in the same transaction as the change it describes. */
@Injectable()
export class SessionService {
  private readonly csrfKey: Buffer;

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly config: ConfigService<Env, true>,
    private readonly audit: AuthAudit,
    private readonly access: AccessService,
  ) {
    this.csrfKey = deriveKey(
      this.config.get('JWT_ACCESS_SECRET', { infer: true }),
      'csrf',
    );
  }

  async grant(
    user: Pick<typeof users.$inferSelect, 'userId' | 'fullName'>,
    assignment: Assignment,
    client: ClientInfo,
    device: DeviceDto | undefined,
    viaSelection: boolean,
    channel: Channel = 'WEB',
    /** Set when the user switches role or place: that session ends in the same transaction as this one opens. */
    switchFrom?: SwitchFrom,
  ): Promise<Granted> {
    const sessionToken = randomBytes(32).toString('base64url');
    const sessionId = randomUUID();
    const { idle, absolute } = this.lifetimes(channel);

    let refused: 'SOURCE_NOT_LIVE' | 'NOT_AVAILABLE' | undefined;
    const done = await this.audit
      .transaction(client, user.userId, async (tx) => {
        // A new session for a new role or place (OWASP: a new session id whenever the privileges change); the old one
        // ends, and the new one ends when the old one would have: a switch never extends the absolute timeout.
        const [old] = switchFrom
          ? await tx
              .update(sessions)
              .set({ revokedAt: new Date(), revokedReason: 'SWITCHED' })
              .where(
                and(
                  eq(sessions.sessionId, switchFrom.sessionId),
                  eq(sessions.userId, user.userId),
                  eq(sessions.channel, 'WEB'),
                  isLive(new Date()),
                ),
              )
              .returning({
                hash: sessions.refreshHash,
                absoluteAt: sessions.absoluteExpiresAt,
              })
          : [];
        if (switchFrom && !old) {
          refused = 'SOURCE_NOT_LIVE';
          throw new UnauthorizedException();
        }
        const absoluteAt =
          old?.absoluteAt ?? new Date(Date.now() + absolute * 1000);
        await tx.insert(sessions).values({
          sessionId,
          userId: user.userId,
          refreshHash: sha256(sessionToken),
          assignmentId: assignment.assignmentId,
          placeBk: switchFrom?.placeId ?? null,
          channel,
          deviceId: channel === 'MOBILE' ? (device?.deviceId ?? null) : null,
          ipAddress: client.ip,
          userAgentHash: client.userAgent ? sha256(client.userAgent) : null,
          idleExpiresAt: new Date(
            Math.min(Date.now() + idle * 1000, absoluteAt.getTime()),
          ),
          absoluteExpiresAt: absoluteAt,
        });
        await tx
          .insert(sessionClients)
          .values({ sessionId, ...sessionClient(client, device) });
        // Read inside the transaction: a role or place that ended since it was checked undoes the whole change.
        const current = await this.currentAssignment(tx, {
          sessionId,
          userId: user.userId,
        });
        if (!current) {
          refused = 'NOT_AVAILABLE';
          throw new ForbiddenException('This role or place is not available');
        }
        // Role and node are recorded by name as well, so the proof does not depend on rows that can change later.
        await this.audit.record(
          client,
          switchFrom ? 'SESSION_SWITCHED' : 'LOGIN_SUCCESS',
          'SUCCESS',
          {
            userId: user.userId,
            sessionId,
            detail: {
              assignmentId: assignment.assignmentId,
              role: assignment.roleName,
              node: assignment.nodeName,
              ...(switchFrom
                ? { from: switchFrom.sessionId, placeId: switchFrom.placeId }
                : { viaSelection }),
              channel,
            },
          },
          tx,
        );
        return { old, absoluteAt, current };
      })
      .catch(async (error: unknown) => {
        // The rollback took every event of the transaction with it: a refusal is recorded on its own.
        if (refused) {
          await this.audit.record(
            client,
            switchFrom ? 'SESSION_SWITCH_DENIED' : 'LOGIN_DENIED',
            'DENIED',
            {
              userId: user.userId,
              sessionId: switchFrom?.sessionId,
              detail: {
                reason: refused,
                assignmentId: assignment.assignmentId,
                placeId: switchFrom?.placeId,
              },
            },
          );
        }
        throw error;
      });
    if (done.old) await this.redis.del(cacheKey(done.old.hash));
    const remembered = {
      sessionId,
      userId: user.userId,
      absoluteAt: done.absoluteAt.getTime(),
      channel,
    };
    // A web token opens the session itself; a mobile refresh token only buys access tokens, so it is never cached.
    let access: Awaited<ReturnType<SessionService['issueAccess']>> | undefined;
    if (channel === 'MOBILE') access = await this.issueAccess(remembered);
    else await this.remember(sha256(sessionToken), remembered);
    return {
      ...access,
      sessionToken,
      ...(await this.present(sessionId, done.current)),
    };
  }

  /** What the page needs to show after a reload: who is signed in, and what they may do. Ends the session if its role or place ran out. */
  async describe(
    session: { userId: number; sessionId: string },
    client: ClientInfo,
  ): Promise<SessionView> {
    const view = await this.view(session);
    if (!view) {
      await this.end(session, 'ASSIGNMENT_INVALID', client);
      throw new UnauthorizedException();
    }
    return view;
  }

  private async view(session: {
    userId: number;
    sessionId: string;
  }): Promise<SessionView | undefined> {
    const current = await this.currentAssignment(this.db, session);
    return current && this.present(session.sessionId, current);
  }

  private async present(
    sessionId: string,
    current: Current,
  ): Promise<SessionView> {
    return {
      csrfToken: this.csrfToken(sessionId),
      permissions: await this.access.permissions(
        current.assignment.assignmentId,
      ),
      ...current,
    };
  }

  async logout(token: string, client: ClientInfo): Promise<void> {
    const hash = sha256(token);
    // Who is signing out, first: the audit trigger records the revocation under their name.
    const [owner] = await this.db
      .select({ userId: sessions.userId })
      .from(sessions)
      .where(eq(sessions.refreshHash, hash));
    await this.audit.transaction(client, owner?.userId, async (tx) => {
      const [session] = await tx
        .update(sessions)
        .set({ revokedAt: new Date(), revokedReason: 'LOGOUT' })
        .where(and(eq(sessions.refreshHash, hash), isNull(sessions.revokedAt)))
        .returning({ sessionId: sessions.sessionId, userId: sessions.userId });
      await this.audit.record(
        client,
        'LOGOUT',
        session ? 'SUCCESS' : 'FAILURE',
        {
          userId: session?.userId,
          sessionId: session?.sessionId,
          detail: session ? {} : { reason: 'UNKNOWN_OR_REVOKED_TOKEN' },
        },
        tx,
      );
    });
    await this.redis.del(cacheKey(hash));
  }

  /**
   * A new sign-in in a tab overwrites the cookie of the session that tab had: that session ends too, instead of living on,
   * unseen, until it expires. A token that is unknown or already ended is ignored.
   */
  async endReplaced(token: string, client: ClientInfo): Promise<void> {
    const [row] = await this.db
      .select({ userId: sessions.userId, sessionId: sessions.sessionId })
      .from(sessions)
      .where(
        and(
          eq(sessions.refreshHash, sha256(token)),
          eq(sessions.channel, 'WEB'),
          isNull(sessions.revokedAt),
        ),
      );
    if (row)
      await this.end(row, 'REPLACED', client, 'SESSION_ENDED', 'SUCCESS');
  }

  /** After a change that ended every session of a user in the database (a password change, a deactivation): forget them here too. */
  async forgetUser(userId: number): Promise<void> {
    const rows = await this.db
      .select({ hash: sessions.refreshHash, sessionId: sessions.sessionId })
      .from(sessions)
      .where(
        and(
          eq(sessions.userId, userId),
          gt(sessions.absoluteExpiresAt, new Date()),
        ),
      );
    if (rows.length > 0) {
      await this.redis.del(...rows.map(({ hash }) => cacheKey(hash)));
      for (const { sessionId } of rows) await this.withdrawAccess(sessionId);
    }
  }

  // ----------------------------------------------------------------------------------------------- mobile app

  /** How long a mobile refresh token lasts without being used (never past the session's absolute end). */
  get mobileIdleSeconds(): number {
    return this.lifetimes('MOBILE').idle;
  }

  /** Used by the guard for `Authorization: Bearer`: a live mobile access token, or null. */
  async authenticateAccess(
    token: string,
  ): Promise<{ userId: number; sessionId: string } | null> {
    const key = accessKey(sha256(token));
    const cached = await this.redis.get(key);
    if (!cached) return null;
    const session = JSON.parse(cached) as Remembered;
    if (session.absoluteAt <= Date.now() || !(await this.confirm(session))) {
      await this.redis.del(key);
      return null;
    }
    return { userId: session.userId, sessionId: session.sessionId };
  }

  /**
   * The next token pair of a mobile session, for its refresh token. The refresh token is replaced every time: the one it
   * replaces is kept, and seeing it again means it was copied, so the session ends (the app and the copy both lose it).
   * Only a retry from the same device within REFRESH_RETRY_SECONDS of the rotation (the answer was lost, or the app sent
   * the request twice) gets the same pair again instead. The device must be the one that opened the session. Every
   * outcome is audited.
   */
  async refreshMobile(
    token: string,
    deviceId: string,
    client: ClientInfo,
  ): Promise<MobileTokens> {
    const hash = sha256(token);
    const now = new Date();
    const result = await this.audit.transaction(
      client,
      undefined,
      async (tx) => {
        const [row] = await tx
          .select({
            sessionId: sessions.sessionId,
            userId: sessions.userId,
            deviceId: sessions.deviceId,
            current: sql<boolean>`${sessions.refreshHash} = ${hash}`,
            live: sql<boolean>`${sessions.revokedAt} IS NULL AND ${sessions.idleExpiresAt} > now() AND ${sessions.absoluteExpiresAt} > now()`,
            absoluteAt: sessions.absoluteExpiresAt,
          })
          .from(sessions)
          .where(
            and(
              eq(sessions.channel, 'MOBILE'),
              or(
                eq(sessions.refreshHash, hash),
                eq(sessions.prevRefreshHash, hash),
              ),
            ),
          )
          .for('update');
        const refuse = async (reason: string, end: boolean) => {
          if (row && end && row.live) {
            await tx
              .update(sessions)
              .set({ revokedAt: now, revokedReason: reason })
              .where(eq(sessions.sessionId, row.sessionId));
          }
          await this.audit.record(
            client,
            'MOBILE_REFRESH_DENIED',
            'DENIED',
            {
              userId: row?.userId,
              sessionId: row?.sessionId,
              detail: { reason, sessionEnded: !!row && end && row.live },
            },
            tx,
          );
          return { refused: true as const, sessionId: row?.sessionId };
        };
        if (!row) return refuse('UNKNOWN_TOKEN', false);
        if (!row.live) return refuse('SESSION_ENDED', false);
        if (!row.current) {
          const sealed = await this.redis.get(retryKey(hash));
          const issued = sealed ? unseal(token, sealed) : null;
          if (!issued || issued.deviceId !== deviceId)
            return refuse('REFRESH_TOKEN_REUSED', true);
          await this.audit.record(
            client,
            'MOBILE_TOKEN_REFRESHED',
            'SUCCESS',
            {
              userId: row.userId,
              sessionId: row.sessionId,
              detail: { retry: true },
            },
            tx,
          );
          return { refused: false as const, retry: true, row, issued };
        }
        if (row.deviceId !== deviceId) return refuse('OTHER_DEVICE', true);
        if (!(await this.currentAssignment(tx, row)))
          return refuse('ASSIGNMENT_INVALID', true);

        const next = randomBytes(32).toString('base64url');
        const { idle } = this.lifetimes('MOBILE');
        const [rotated] = await tx
          .update(sessions)
          .set({
            refreshHash: sha256(next),
            prevRefreshHash: hash,
            rotatedAt: now,
            lastSeenAt: now,
            idleExpiresAt: sql`least(now() + make_interval(secs => ${idle}), ${sessions.absoluteExpiresAt})`,
          })
          .where(eq(sessions.sessionId, row.sessionId))
          .returning({ idleAt: sessions.idleExpiresAt });
        await this.audit.record(
          client,
          'MOBILE_TOKEN_REFRESHED',
          'SUCCESS',
          { userId: row.userId, sessionId: row.sessionId },
          tx,
        );
        const issued: Issued = {
          deviceId,
          accessToken: randomBytes(32).toString('base64url'),
          accessUntil:
            Date.now() + this.accessSeconds(row.absoluteAt.getTime()) * 1000,
          refreshToken: next,
          refreshUntil: rotated!.idleAt.getTime(),
        };
        // Kept before the commit, so a second request with the same token, waiting for this row's lock, finds it.
        await this.redis.set(
          retryKey(hash),
          seal(token, issued),
          'EX',
          REFRESH_RETRY_SECONDS,
        );
        return { refused: false as const, retry: false, row, issued };
      },
    );
    if (result.refused) {
      if (result.sessionId) await this.withdrawAccess(result.sessionId);
      throw new UnauthorizedException();
    }
    const { row, issued, retry } = result;
    if (!retry)
      await this.issueAccess(
        {
          sessionId: row.sessionId,
          userId: row.userId,
          absoluteAt: row.absoluteAt.getTime(),
          channel: 'MOBILE',
        },
        issued.accessToken,
      );
    return {
      accessToken: issued.accessToken,
      accessExpiresIn: secondsUntil(issued.accessUntil),
      refreshToken: issued.refreshToken,
      refreshExpiresIn: secondsUntil(issued.refreshUntil),
    };
  }

  /** Sign-out of the app: the session ends in the database, and its access token stops working at once. */
  async logoutMobile(
    session: { userId: number; sessionId: string },
    client: ClientInfo,
  ): Promise<void> {
    await this.end(session, 'LOGOUT', client, 'LOGOUT', 'SUCCESS');
  }

  /** Life of a new access token: its configured time, never past the session's absolute end. */
  private accessSeconds(absoluteAt: number): number {
    return Math.max(
      1,
      Math.min(
        this.config.get('MOBILE_ACCESS_TTL_SECONDS', { infer: true }),
        Math.ceil((absoluteAt - Date.now()) / 1000),
      ),
    );
  }

  /** A new access token for a mobile session; the previous one stops working. */
  private async issueAccess(
    session: Remembered,
    accessToken = randomBytes(32).toString('base64url'),
  ): Promise<Pick<MobileTokens, 'accessToken' | 'accessExpiresIn'>> {
    const hash = sha256(accessToken);
    const seconds = this.accessSeconds(session.absoluteAt);
    await this.withdrawAccess(session.sessionId);
    await this.redis
      .multi()
      .set(accessKey(hash), JSON.stringify(session), 'EX', seconds)
      .set(
        accessOfSession(session.sessionId),
        hash.toString('hex'),
        'EX',
        seconds,
      )
      .exec();
    return { accessToken, accessExpiresIn: seconds };
  }

  private async withdrawAccess(sessionId: string): Promise<void> {
    const current = await this.redis.get(accessOfSession(sessionId));
    if (current)
      await this.redis.del(`macc:${current}`, accessOfSession(sessionId));
  }

  private lifetimes(channel: Channel): { idle: number; absolute: number } {
    const absolute = this.config.get(
      channel === 'MOBILE'
        ? 'MOBILE_SESSION_ABSOLUTE_SECONDS'
        : 'SESSION_ABSOLUTE_SECONDS',
      { infer: true },
    );
    const idle = this.config.get(
      channel === 'MOBILE'
        ? 'MOBILE_SESSION_IDLE_SECONDS'
        : 'SESSION_IDLE_SECONDS',
      { infer: true },
    );
    return { idle: Math.min(idle, absolute), absolute };
  }

  /** Which of these tokens no longer belong to a live session. Only reads: no session is touched or extended. */
  async ended(tokens: string[]): Promise<Set<string>> {
    if (tokens.length === 0) return new Set();
    const live = await this.db
      .select({ hash: sessions.refreshHash })
      .from(sessions)
      .where(
        and(
          inArray(sessions.refreshHash, tokens.map(sha256)),
          isLive(new Date()),
        ),
      );
    const liveHashes = new Set(live.map(({ hash }) => hash.toString('hex')));
    return new Set(
      tokens.filter((token) => !liveHashes.has(sha256(token).toString('hex'))),
    );
  }

  /** Whether the header a request sent is the CSRF token of its session. */
  csrfValid(sessionId: string, supplied: unknown): boolean {
    if (typeof supplied !== 'string') return false;
    const wanted = Buffer.from(this.csrfToken(sessionId));
    const given = Buffer.from(supplied);
    return wanted.length === given.length && timingSafeEqual(wanted, given);
  }

  /**
   * Used by the guard on every request. The session is found in Redis (and loaded from the database, once, if Redis does not
   * have it): a revoked or expired session stops working at once, and activity extends the idle timeout. Once a minute the
   * database confirms the session is still live and records the activity, so a session ended by the database alone does
   * not outlive that minute.
   */
  async authenticate(
    token: string,
  ): Promise<{ userId: number; sessionId: string } | null> {
    const hash = sha256(token);
    const key = cacheKey(hash);
    const cached = await this.redis.get(key);
    if (!cached) {
      return this.load(hash);
    }
    const session = JSON.parse(cached) as Remembered;
    if (session.absoluteAt <= Date.now() || !(await this.confirm(session))) {
      await this.redis.del(key);
      return null;
    }
    await this.redis.expire(key, this.cacheSeconds(session.absoluteAt));
    return { userId: session.userId, sessionId: session.sessionId };
  }

  /** Redis does not have the session (it was flushed, or this is the first request): the database does, or nobody does. */
  private async load(
    hash: Buffer,
  ): Promise<{ userId: number; sessionId: string } | null> {
    const [row] = await this.db
      .select({
        sessionId: sessions.sessionId,
        userId: sessions.userId,
        absoluteAt: sessions.absoluteExpiresAt,
      })
      .from(sessions)
      .where(
        and(
          eq(sessions.refreshHash, hash),
          eq(sessions.channel, 'WEB'),
          isLive(new Date()),
        ),
      );
    if (!row) {
      return null;
    }
    await this.remember(hash, {
      ...row,
      absoluteAt: row.absoluteAt.getTime(),
      channel: 'WEB',
    });
    return { userId: row.userId, sessionId: row.sessionId };
  }

  /** At most once a minute per session: the database confirms it is still live and records the activity. */
  private async confirm(session: Remembered): Promise<boolean> {
    const due = await this.redis.set(
      `slide:${session.sessionId}`,
      '1',
      'EX',
      IDLE_SLIDE_INTERVAL_SECONDS,
      'NX',
    );
    if (!due) {
      return true;
    }
    const now = new Date();
    const [live] = await this.db
      .update(sessions)
      .set({
        lastSeenAt: now,
        idleExpiresAt: this.slidingIdleExpiry(session.channel ?? 'WEB'),
      })
      .where(and(eq(sessions.sessionId, session.sessionId), isLive(now)))
      .returning({ sessionId: sessions.sessionId });
    return !!live;
  }

  /**
   * The user's name, the assignment the session runs under and the place it is limited to, or nothing once the user is
   * no longer active or that assignment or place is no longer in force. nodeName names that place, or every place of the user when it has none.
   */
  private async currentAssignment(
    tx: Database | Tx,
    session: { sessionId: string; userId: number },
  ): Promise<Current | undefined> {
    const { rows } = await tx.execute<
      {
        fullName: string;
        photo: string | null;
        placeId: number | null;
      } & Assignment
    >(sql`
      SELECT u.full_name AS "fullName",
             CASE WHEN u.photo_key IS NOT NULL THEN (extract(epoch FROM u.photo_updated_at) * 1000)::bigint::text END AS photo,
             ra.assignment_id::int AS "assignmentId", r.role_name AS "roleName",
             COALESCE(p.name, ${sql.raw(PLACES)}) AS "nodeName", p.id AS "placeId"
        FROM auth.sessions se
        JOIN auth.users u ON u.user_id = se.user_id AND u.status = 'ACTIVE'
        JOIN master.role_assignments ra ON ra.assignment_id = se.assignment_id
        JOIN master.roles r ON r.role_id = ra.role_id
        LEFT JOIN LATERAL ${SESSION_PLACE} p ON true
       WHERE se.session_id = ${session.sessionId} AND se.user_id = ${session.userId}
         AND ra.valid_during @> now() AND (se.place_bk IS NULL OR p.id IS NOT NULL)`);
    if (!rows[0]) {
      return undefined;
    }
    const { fullName, photo, placeId, ...assignment } = rows[0];
    return { user: { fullName, photo }, assignment, placeId };
  }

  private csrfToken(sessionId: string): string {
    return createHmac('sha256', this.csrfKey)
      .update(sessionId)
      .digest('base64url');
  }

  /** Redis keeps the session for the idle timeout (and never past its absolute expiry), renewed by every request. */
  private cacheSeconds(absoluteAt: number): number {
    const idle = this.config.get('SESSION_IDLE_SECONDS', { infer: true });
    return Math.max(
      1,
      Math.min(idle, Math.ceil((absoluteAt - Date.now()) / 1000)),
    );
  }

  private async remember(hash: Buffer, session: Remembered): Promise<void> {
    await this.redis.set(
      cacheKey(hash),
      JSON.stringify(session),
      'EX',
      this.cacheSeconds(session.absoluteAt),
    );
  }

  /** Ends one session in the database and in Redis, with the event and the row change under the user's name. */
  private async end(
    session: { userId: number; sessionId: string },
    reason: string,
    client: ClientInfo,
    event = 'SESSION_ENDED',
    outcome: 'SUCCESS' | 'DENIED' = 'DENIED',
  ): Promise<void> {
    const row = await this.audit.transaction(
      client,
      session.userId,
      async (tx) => {
        const [ended] = await tx
          .update(sessions)
          .set({ revokedAt: new Date(), revokedReason: reason })
          .where(
            and(
              eq(sessions.sessionId, session.sessionId),
              isNull(sessions.revokedAt),
            ),
          )
          .returning({ hash: sessions.refreshHash });
        await this.audit.record(
          client,
          event,
          outcome,
          { ...session, detail: { reason } },
          tx,
        );
        return ended;
      },
    );
    if (row) await this.redis.del(cacheKey(row.hash));
    await this.withdrawAccess(session.sessionId);
  }

  /** now + idle timeout of the channel, never past the absolute expiry of the session row being updated. */
  private slidingIdleExpiry(channel: Channel) {
    const { idle } = this.lifetimes(channel);
    return sql`least(now() + make_interval(secs => ${idle}), ${sessions.absoluteExpiresAt})`;
  }
}
