import { randomBytes, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { and, desc, eq, isNull, lte, ne, or, sql } from 'drizzle-orm';
import type { Redis } from 'ioredis';
import { DB, type Database } from '../../../db/db.module.js';
import { REDIS } from '../../../redis/redis.module.js';
import {
  credentials,
  passwordHistory,
  sessions,
  users,
} from '../../../db/schema.js';
import { AuthAudit } from './auth-audit.service.js';
import { isUniqueViolation } from './admin-transaction.service.js';
import {
  ASSIGNMENT_COLUMNS,
  type Assignment,
  type Place,
  placesOf,
} from '../utils/assignment.js';
import { type ClientInfo, isLocalClient } from '../decorators/client-info.js';
import type { ChangePasswordDto } from '../dto/change-password.dto.js';
import type { ForgotPasswordDto } from '../dto/forgot-password.dto.js';
import type { ForgotPasswordOtpDto } from '../dto/forgot-password-otp.dto.js';
import type { LoginDto } from '../dto/login.dto.js';
import type { LoginOtpDto } from '../dto/login-otp.dto.js';
import type { PasswordOtpRequestDto } from '../dto/password-otp-request.dto.js';
import type { SelectAssignmentDto } from '../dto/select-assignment.dto.js';
import type { SwitchSessionDto } from '../dto/switch-session.dto.js';
import type {
  ChangeMobileDto,
  MobileOtpRequestDto,
} from '../../profile/dto/profile.dto.js';
import { maskMobile, normalizeMobile } from '../utils/mobile.js';
import {
  OTP_TTL_SECONDS,
  RESEND_SECONDS,
  type OtpCheck,
  OtpService,
} from './otp.service.js';
import {
  hashPassword,
  needsRehash,
  verifyPassword,
} from '../utils/password.js';
import { passwordViolation } from '../utils/password-policy.js';
import {
  type Channel,
  type Granted,
  SessionService,
} from './session.service.js';

export type LoginResult =
  | ({ status: 'OK' } & Granted)
  | { status: 'SELECT'; selectionToken: string; assignments: Assignment[] }
  | { status: 'RESET_REQUIRED' }
  /** Sign-in, step two: the OTP sent to the registered mobile (every sign-in, web and app). */
  | {
      status: 'OTP';
      otpToken: string;
      mobileHint: string;
      expiresInSeconds: number;
      resendInSeconds: number;
    };

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;
const SELECTION_TOKEN_SECONDS = 120;
const PASSWORD_HISTORY_DEPTH = 5;

/** PENDING (an OTP already sent, still unused) only comes back for sign-in, which uses it; anywhere else it means wait. */
const otpRefusal = (
  reason: 'PENDING' | 'COOLDOWN' | 'LIMIT' | 'SEND_FAILED',
) =>
  reason === 'SEND_FAILED'
    ? new ServiceUnavailableException(
        'The OTP could not be sent. Try again in a moment.',
      )
    : new HttpException(
        reason === 'COOLDOWN' || reason === 'PENDING'
          ? 'Wait a minute before asking for another OTP.'
          : 'Too many OTPs requested. Try again in a few minutes.',
        HttpStatus.TOO_MANY_REQUESTS,
      );

const otpMessage = (check: Exclude<OtpCheck, { outcome: 'OK' }>): string =>
  check.outcome !== 'WRONG'
    ? 'The OTP has expired or is not valid. Request a new one.'
    : check.triesLeft > 0
      ? `Incorrect OTP. ${check.triesLeft} ${check.triesLeft === 1 ? 'try' : 'tries'} left.`
      : 'Incorrect OTP. Request a new one.';

// Checked when the username does not exist, so the response time does not reveal valid usernames.
const DUMMY_HASH = await hashPassword(randomBytes(16).toString('hex'));

/**
 * Proves who the caller is and which of their assignments they work under. Every outcome is audited with the caller's
 * IP, user agent and X-Forwarded-For; the reason for a refusal goes only to the audit trail, never to the client.
 */
@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly jwt: JwtService,
    private readonly audit: AuthAudit,
    private readonly sessions: SessionService,
    private readonly otp: OtpService,
  ) {}

  /**
   * Sign-in, step one: the username and password. When they are right an OTP goes to the registered mobile (every sign-in,
   * web and app) and the answer says so; nothing is opened until step two. A forced password change comes first: its own
   * page proves the person with an OTP as well.
   */
  async login(
    { username, password }: LoginDto,
    client: ClientInfo,
  ): Promise<LoginResult> {
    const { user, credential } = await this.authenticate(
      username,
      password,
      'login',
      client,
    );
    if (credential.mustReset) {
      await this.audit.record(client, 'LOGIN_DENIED', 'DENIED', {
        userId: user.userId,
        detail: { reason: 'PASSWORD_RESET_REQUIRED' },
      });
      // Not an error: the password is right, and the next step is to change it. Answering 200 keeps the browser console clean.
      return { status: 'RESET_REQUIRED' };
    }
    const mobile = normalizeMobile(user.mobile);
    if (!mobile) {
      await this.audit.record(client, 'LOGIN_DENIED', 'DENIED', {
        userId: user.userId,
        detail: { reason: 'NO_VALID_MOBILE' },
      });
      throw new ForbiddenException(
        'No valid mobile number is registered for this account, so the sign-in OTP cannot be sent. Contact the administrator.',
      );
    }
    const issued = await this.otp.issue(
      user.userId,
      mobile,
      'login',
      isLocalClient(client),
    );
    if (issued.status === 'PENDING') {
      // Signed in again within the minute: the OTP already sent goes on working, and no new SMS is sent.
      await this.audit.record(client, 'LOGIN_OTP_PENDING', 'SUCCESS', {
        userId: user.userId,
        detail: { mobile: maskMobile(mobile) },
      });
      return {
        status: 'OTP',
        otpToken: issued.token,
        mobileHint: maskMobile(mobile),
        expiresInSeconds: issued.expiresInSeconds,
        resendInSeconds: issued.resendInSeconds,
      };
    }
    if (issued.status !== 'SENT') {
      await this.audit.record(client, 'LOGIN_OTP_NOT_SENT', 'DENIED', {
        userId: user.userId,
        detail: { reason: issued.status },
      });
      throw otpRefusal(issued.status);
    }
    await this.audit.record(client, 'LOGIN_OTP_SENT', 'SUCCESS', {
      userId: user.userId,
      detail: { mobile: maskMobile(mobile), reference: issued.reference },
    });
    return {
      status: 'OTP',
      otpToken: issued.token,
      mobileHint: maskMobile(mobile),
      expiresInSeconds: OTP_TTL_SECONDS,
      resendInSeconds: RESEND_SECONDS,
    };
  }

  /**
   * Sign-in, step two: the OTP. The token names whose it is; an OTP of another purpose never matches, three wrong tries
   * use it up (the person signs in again, and the password attempt counts). Then the sign-in goes on as before: the role
   * to work under, or the session.
   */
  async loginOtp(
    { otpToken, otp, device }: LoginOtpDto,
    client: ClientInfo,
    channel: Channel = 'WEB',
  ): Promise<LoginResult> {
    const userId = await this.otp.owner(otpToken);
    if (userId === null)
      return this.loginOtpFailed(client, undefined, { outcome: 'EXPIRED' });
    // Deactivated, locked or told to change the password in the minutes between the two steps: checked before the OTP,
    // so it is not used up.
    const [row] = await this.db
      .select({ user: users, credential: credentials })
      .from(users)
      .innerJoin(credentials, eq(credentials.userId, users.userId))
      .where(and(eq(users.userId, userId), eq(users.status, 'ACTIVE')));
    const locked =
      !!row?.credential.lockedUntil && row.credential.lockedUntil > new Date();
    if (!row || locked) {
      await this.audit.record(client, 'LOGIN_OTP_FAILED', 'FAILURE', {
        userId,
        detail: { reason: row ? 'LOCKED' : 'INACTIVE' },
      });
      throw new UnauthorizedException('Invalid credentials');
    }
    if (row.credential.mustReset) {
      await this.audit.record(client, 'LOGIN_DENIED', 'DENIED', {
        userId,
        detail: { reason: 'PASSWORD_RESET_REQUIRED' },
      });
      return { status: 'RESET_REQUIRED' };
    }
    const check = await this.otp.verify(otpToken, userId, otp, false, 'login');
    if (check.outcome !== 'OK')
      return this.loginOtpFailed(client, userId, check);
    await this.audit.transaction(client, userId, async (tx) => {
      await tx
        .update(credentials)
        .set({ lastLoginAt: new Date() })
        .where(eq(credentials.userId, userId));
    });
    return this.afterProof(row.user, client, device, channel);
  }

  private async loginOtpFailed(
    client: ClientInfo,
    userId: number | undefined,
    check: Exclude<OtpCheck, { outcome: 'OK' }>,
  ): Promise<never> {
    await this.audit.record(client, 'LOGIN_OTP_FAILED', 'FAILURE', {
      userId,
      detail:
        check.outcome === 'WRONG'
          ? { reason: check.outcome, triesLeft: check.triesLeft }
          : { reason: check.outcome },
    });
    throw new BadRequestException(otpMessage(check));
  }

  /** Who the person is has been proven (password and OTP): the role to work under, or the session. */
  private async afterProof(
    user: typeof users.$inferSelect,
    client: ClientInfo,
    device: LoginOtpDto['device'],
    channel: Channel,
  ): Promise<LoginResult> {
    const assignments = await this.assignmentsOf(user.userId);
    if (assignments.length === 0) {
      await this.audit.record(client, 'LOGIN_DENIED', 'DENIED', {
        userId: user.userId,
        detail: { reason: 'NO_VALID_ASSIGNMENT' },
      });
      throw new ForbiddenException(
        'No access has been assigned to this account',
      );
    }
    if (assignments.length > 1) {
      await this.audit.record(client, 'LOGIN_CHALLENGE', 'SUCCESS', {
        userId: user.userId,
        detail: {
          offeredAssignmentIds: assignments.map((a) => a.assignmentId),
        },
      });
      // Works once: its id is kept until it is used or runs out, so a copied token cannot open a second session.
      const jti = randomUUID();
      await this.redis.set(`select:${jti}`, '1', 'EX', SELECTION_TOKEN_SECONDS);
      const selectionToken = await this.jwt.signAsync(
        { sub: String(user.userId), typ: 'select', jti },
        { expiresIn: SELECTION_TOKEN_SECONDS },
      );
      return { status: 'SELECT', selectionToken, assignments };
    }
    return {
      status: 'OK',
      ...(await this.sessions.grant(
        user,
        assignments[0]!,
        client,
        device,
        false,
        channel,
      )),
    };
  }

  /** Second step when the user has several assignments: the chosen one is re-checked before a session is created. */
  async select(
    { selectionToken, assignmentId, device }: SelectAssignmentDto,
    client: ClientInfo,
    channel: Channel = 'WEB',
  ): Promise<LoginResult> {
    const payload = await this.jwt
      .verifyAsync<{ sub: string; typ?: string; jti?: string; iat?: number }>(
        selectionToken,
      )
      .catch(() => null);
    const unused =
      payload?.typ === 'select' &&
      !!payload.jti &&
      (await this.redis.del(`select:${payload.jti}`)) === 1;
    if (!payload || !unused) {
      await this.audit.record(client, 'LOGIN_SELECT_DENIED', 'DENIED', {
        detail: { reason: 'BAD_SELECTION_TOKEN', assignmentId },
      });
      throw new UnauthorizedException();
    }

    const userId = Number(payload.sub);
    const available = await this.available(userId, assignmentId);
    // A token from before the latest password change or reset belongs to a sign-in that change was meant to end.
    const passwordSetAt = available?.user.passwordSetAt;
    if (
      passwordSetAt &&
      (payload.iat ?? 0) < Math.floor(passwordSetAt.getTime() / 1000)
    ) {
      await this.audit.record(client, 'LOGIN_SELECT_DENIED', 'DENIED', {
        userId,
        detail: { reason: 'PASSWORD_CHANGED_SINCE', assignmentId },
      });
      throw new UnauthorizedException();
    }
    if (!available) {
      await this.audit.record(client, 'LOGIN_SELECT_DENIED', 'DENIED', {
        userId,
        detail: { reason: 'ASSIGNMENT_NOT_AVAILABLE', assignmentId },
      });
      throw new ForbiddenException('This assignment is not available');
    }
    return {
      status: 'OK',
      ...(await this.sessions.grant(
        available.user,
        available.assignment,
        client,
        device,
        true,
        channel,
      )),
    };
  }

  /** The roles and places a signed-in user can switch to (header menu). */
  async choices(
    userId: number,
  ): Promise<{ assignments: Assignment[]; places: Place[] }> {
    const [assignments, places] = await Promise.all([
      this.assignmentsOf(userId),
      this.db.execute<Place>(placesOf(userId)),
    ]);
    return { assignments, places: places.rows };
  }

  /**
   * Switches a signed-in user to another of their roles and/or places without signing in again. Both are checked again
   * here; the switch opens a new session and ends the current one (see SessionService.grant).
   */
  async switchSession(
    { userId, sessionId }: { userId: number; sessionId: string },
    { assignmentId, placeId, device }: SwitchSessionDto,
    client: ClientInfo,
  ): Promise<Granted> {
    const [available, places] = await Promise.all([
      this.available(userId, assignmentId),
      placeId === null
        ? null
        : this.db.execute<Place>(placesOf(userId, placeId)),
    ]);
    const place = places?.rows[0];
    if (!available || (placeId !== null && !place)) {
      await this.audit.record(client, 'SESSION_SWITCH_DENIED', 'DENIED', {
        userId,
        sessionId,
        detail: { reason: 'NOT_AVAILABLE', assignmentId, placeId },
      });
      throw new ForbiddenException('This role or place is not available');
    }
    // The audit names the place the new session works in.
    const { user, assignment } = available;
    const named = {
      ...assignment,
      nodeName: place?.name ?? assignment.nodeName,
    };
    return this.sessions.grant(user, named, client, device, false, 'WEB', {
      sessionId,
      placeId,
    });
  }

  /** Step one of a password change: proves the current password, then sends an OTP to the registered mobile number. */
  async requestPasswordOtp(
    { username, currentPassword }: PasswordOtpRequestDto,
    client: ClientInfo,
  ): Promise<{
    otpToken: string;
    mobileHint: string;
    expiresInSeconds: number;
  }> {
    const { user } = await this.authenticate(
      username,
      currentPassword,
      'change-password',
      client,
    );
    const mobile = normalizeMobile(user.mobile);
    if (!mobile) {
      await this.audit.record(client, 'PASSWORD_OTP_NOT_SENT', 'DENIED', {
        userId: user.userId,
        detail: { reason: 'NO_VALID_MOBILE' },
      });
      throw new ForbiddenException(
        'No valid mobile number is registered for this account. Contact the administrator.',
      );
    }

    const issued = await this.otp.issue(
      user.userId,
      mobile,
      'password',
      isLocalClient(client),
    );
    if (issued.status !== 'SENT') {
      await this.audit.record(client, 'PASSWORD_OTP_NOT_SENT', 'DENIED', {
        userId: user.userId,
        detail: { reason: issued.status },
      });
      throw otpRefusal(issued.status);
    }
    await this.audit.record(client, 'PASSWORD_OTP_SENT', 'SUCCESS', {
      userId: user.userId,
      detail: { mobile: maskMobile(mobile), reference: issued.reference },
    });
    return {
      otpToken: issued.token,
      mobileHint: maskMobile(mobile),
      expiresInSeconds: OTP_TTL_SECONDS,
    };
  }

  /**
   * Step two. Works for a forced reset too (the user has no session then), so it proves the current password the same way
   * login does (same lockout, same refusals) and then the OTP sent to the registered mobile. The OTP is checked last, so a
   * refused new password does not use it up. Success ends every session of the user.
   */
  async changePassword(
    {
      username,
      currentPassword,
      newPassword,
      otpToken,
      otp,
    }: ChangePasswordDto,
    client: ClientInfo,
  ): Promise<void> {
    const { user, credential } = await this.authenticate(
      username,
      currentPassword,
      'change-password',
      client,
    );

    const refusal =
      passwordViolation(username, currentPassword, newPassword) ??
      (await this.recentlyUsed(user.userId, newPassword));
    if (refusal) {
      await this.audit.record(client, 'PASSWORD_CHANGE_DENIED', 'DENIED', {
        userId: user.userId,
        detail: { reason: refusal },
      });
      throw new BadRequestException(refusal);
    }

    const check = await this.otp.verify(otpToken, user.userId, otp);
    if (check.outcome !== 'OK') {
      await this.audit.record(client, 'PASSWORD_OTP_FAILED', 'FAILURE', {
        userId: user.userId,
        detail:
          check.outcome === 'WRONG'
            ? { reason: check.outcome, triesLeft: check.triesLeft }
            : { reason: check.outcome },
      });
      throw new BadRequestException(otpMessage(check));
    }

    await this.storePassword(
      client,
      user.userId,
      credential.passwordHash,
      newPassword,
      'PASSWORD_CHANGED',
    );
  }

  /**
   * My profile, a new mobile number, step one. The signed-in user proves it is them with the current password (counted
   * like a sign-in, so it locks the same way), and the OTP goes to the NEW number, which proves the number is theirs.
   * A wrong password is a 400, not a 401: the page would take a 401 for an ended session and send the password again.
   */
  async requestMobileOtp(
    userId: number,
    { mobile, currentPassword }: MobileOtpRequestDto,
    client: ClientInfo,
  ): Promise<{
    otpToken: string;
    mobileHint: string;
    expiresInSeconds: number;
  }> {
    const [me] = await this.db
      .select({ username: users.username, mobile: users.mobile })
      .from(users)
      .where(and(eq(users.userId, userId), eq(users.status, 'ACTIVE')));
    if (!me) {
      throw new UnauthorizedException();
    }
    try {
      await this.authenticate(
        me.username,
        currentPassword,
        'change-mobile',
        client,
      );
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        throw new BadRequestException(
          'The current password is not correct. After 5 wrong tries the account is locked for 15 minutes.',
        );
      }
      throw error;
    }
    if (normalizeMobile(me.mobile) === mobile) {
      throw new BadRequestException('This is already your mobile number');
    }
    const [taken] = await this.db
      .select({ id: users.userId })
      .from(users)
      .where(
        and(
          eq(users.mobile, mobile),
          eq(users.status, 'ACTIVE'),
          ne(users.userId, userId),
        ),
      )
      .limit(1);
    if (taken) {
      throw new ConflictException(
        'That mobile number is already used by another active user',
      );
    }

    const issued = await this.otp.issue(
      userId,
      mobile,
      'mobile',
      isLocalClient(client),
    );
    if (issued.status !== 'SENT') {
      await this.audit.record(client, 'MOBILE_OTP_NOT_SENT', 'DENIED', {
        userId,
        detail: { reason: issued.status, mobile: maskMobile(mobile) },
      });
      throw otpRefusal(issued.status);
    }
    await this.audit.record(client, 'MOBILE_OTP_SENT', 'SUCCESS', {
      userId,
      detail: { mobile: maskMobile(mobile), reference: issued.reference },
    });
    return {
      otpToken: issued.token,
      mobileHint: maskMobile(mobile),
      expiresInSeconds: OTP_TTL_SECONDS,
    };
  }

  /**
   * Step two: the OTP sent to the new number. The number saved is the one the OTP went to (kept with the OTP), never one
   * sent now. The change and its audit event commit together; the change log keeps the old and new number.
   */
  async changeMobile(
    actor: { userId: number; sessionId: string },
    { otpToken, otp }: ChangeMobileDto,
    client: ClientInfo,
  ): Promise<{ mobile: string }> {
    const check = await this.otp.verify(
      otpToken,
      actor.userId,
      otp,
      false,
      'mobile',
    );
    if (check.outcome !== 'OK') {
      await this.audit.record(client, 'MOBILE_OTP_FAILED', 'FAILURE', {
        userId: actor.userId,
        detail:
          check.outcome === 'WRONG'
            ? { reason: check.outcome, triesLeft: check.triesLeft }
            : { reason: check.outcome },
      });
      throw new BadRequestException(otpMessage(check));
    }
    try {
      return await this.audit.transaction(client, actor.userId, async (tx) => {
        await tx.execute(
          sql`SELECT master.begin_request(${actor.sessionId}::uuid, ${client.requestId}::uuid)`,
        );
        const [before] = await tx
          .select({ mobile: users.mobile })
          .from(users)
          .where(eq(users.userId, actor.userId))
          .for('update');
        await tx
          .update(users)
          .set({ mobile: check.mobile })
          .where(eq(users.userId, actor.userId));
        await this.audit.record(
          client,
          'MOBILE_CHANGED',
          'SUCCESS',
          {
            userId: actor.userId,
            sessionId: actor.sessionId,
            detail: {
              from: before?.mobile ? maskMobile(before.mobile) : null,
              to: maskMobile(check.mobile),
            },
          },
          tx,
        );
        return { mobile: check.mobile };
      });
    } catch (error) {
      // Someone else took the number between the OTP and now.
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          'That mobile number is already used by another active user',
        );
      }
      throw error;
    }
  }

  /**
   * Forgotten password, step one. The answer is the same whether or not the username exists, is active or has a mobile
   * number, so the page cannot be used to find accounts: an unknown username gets a token that no OTP matches. Why no OTP
   * was sent goes only to the audit trail. The SMS is sent after the answer, so the time taken does not tell either.
   */
  async requestResetOtp(
    { username }: ForgotPasswordOtpDto,
    client: ClientInfo,
  ): Promise<{ otpToken: string; expiresInSeconds: number }> {
    const answer = (otpToken = randomBytes(32).toString('base64url')) => ({
      otpToken,
      expiresInSeconds: OTP_TTL_SECONDS,
    });
    const [user] = await this.db
      .select({
        userId: users.userId,
        status: users.status,
        mobile: users.mobile,
      })
      .from(users)
      .where(eq(users.username, username))
      .limit(1);
    const mobile =
      user?.status === 'ACTIVE' ? normalizeMobile(user.mobile) : null;
    if (!user || !mobile) {
      const reason = !user
        ? 'UNKNOWN_USER'
        : user.status !== 'ACTIVE'
          ? 'NOT_ACTIVE'
          : 'NO_VALID_MOBILE';
      await this.audit.record(client, 'PASSWORD_RESET_OTP_NOT_SENT', 'DENIED', {
        userId: user?.userId,
        // The username only when it is an account: an unknown one may be anything the person typed.
        detail: { ...(user && { username }), reason },
      });
      return answer();
    }

    const issued = await this.otp.issueInBackground(
      user.userId,
      mobile,
      (reference) =>
        reference === null
          ? this.audit.record(
              client,
              'PASSWORD_RESET_OTP_NOT_SENT',
              'FAILURE',
              {
                userId: user.userId,
                detail: { reason: 'SEND_FAILED' },
              },
            )
          : this.audit.record(client, 'PASSWORD_RESET_OTP_SENT', 'SUCCESS', {
              userId: user.userId,
              detail: { mobile: maskMobile(mobile), reference },
            }),
      isLocalClient(client),
    );
    if (issued.status !== 'QUEUED') {
      await this.audit.record(client, 'PASSWORD_RESET_OTP_NOT_SENT', 'DENIED', {
        userId: user.userId,
        detail: { reason: issued.status },
      });
      return answer();
    }
    return answer(issued.token);
  }

  /**
   * Forgotten password, step two: the OTP sent to the registered mobile proves who the person is. Only the shape rules,
   * which do not depend on the account, are checked before it, so whether a password is the current or a recent one is
   * told only to someone holding the OTP. The OTP is kept while that is checked, so a refused password does not use it up.
   * An unknown or inactive username is refused exactly like a wrong token. Success also lifts a lockout and ends every
   * session of the user.
   */
  async resetPassword(
    { username, newPassword, otpToken, otp }: ForgotPasswordDto,
    client: ClientInfo,
  ): Promise<void> {
    const deny = (detail: object, userId?: number) =>
      this.audit.record(client, 'PASSWORD_RESET_DENIED', 'DENIED', {
        userId,
        detail,
      });
    const shapeRefusal = passwordViolation(username, null, newPassword);
    if (shapeRefusal) {
      await deny({ reason: shapeRefusal });
      throw new BadRequestException(shapeRefusal);
    }

    const [row] = await this.db
      .select({ user: users, credential: credentials })
      .from(users)
      .innerJoin(credentials, eq(credentials.userId, users.userId))
      .where(and(eq(users.username, username), eq(users.status, 'ACTIVE')))
      .limit(1);
    if (!row) {
      await deny({ reason: 'NO_ACTIVE_USER' });
      throw new BadRequestException(otpMessage({ outcome: 'EXPIRED' }));
    }
    const { user, credential } = row;

    const check = await this.otp.verify(otpToken, user.userId, otp, true);
    if (check.outcome !== 'OK') {
      await this.audit.record(client, 'PASSWORD_OTP_FAILED', 'FAILURE', {
        userId: user.userId,
        detail:
          check.outcome === 'WRONG'
            ? {
                reason: check.outcome,
                triesLeft: check.triesLeft,
                via: 'reset',
              }
            : { reason: check.outcome, via: 'reset' },
      });
      throw new BadRequestException(otpMessage(check));
    }

    const [isCurrent, reused] = await Promise.all([
      !!credential.passwordHash &&
        verifyPassword(newPassword, credential.passwordHash),
      this.recentlyUsed(user.userId, newPassword),
    ]);
    const refusal = isCurrent
      ? 'The new password must differ from the current one'
      : reused;
    if (refusal) {
      await deny({ reason: refusal }, user.userId);
      throw new BadRequestException(refusal);
    }
    if (!(await this.otp.consume(otpToken))) {
      await deny({ reason: 'OTP_ALREADY_USED' }, user.userId);
      throw new BadRequestException(otpMessage({ outcome: 'EXPIRED' }));
    }

    await this.storePassword(
      client,
      user.userId,
      credential.passwordHash,
      newPassword,
      'PASSWORD_RESET',
    );
  }

  /**
   * Saves a new password after the OTP was accepted: the old hash goes to the history, the lockout and any forced reset
   * are cleared, and every session of the user ends (in the database and in Redis).
   */
  private async storePassword(
    client: ClientInfo,
    userId: number,
    oldHash: string | null,
    newPassword: string,
    event: 'PASSWORD_CHANGED' | 'PASSWORD_RESET',
  ): Promise<void> {
    const newHash = await hashPassword(newPassword);
    await this.audit.transaction(client, userId, async (tx) => {
      await this.audit.record(
        client,
        'PASSWORD_OTP_VERIFIED',
        'SUCCESS',
        { userId },
        tx,
      );
      if (oldHash) {
        await tx
          .insert(passwordHistory)
          .values({ userId, passwordHash: oldHash });
      }
      await tx
        .update(credentials)
        .set({
          passwordHash: newHash,
          passwordSetAt: new Date(),
          mustReset: false,
          failedAttempts: 0,
          lockedUntil: null,
        })
        .where(eq(credentials.userId, userId));
      const ended = await tx
        .update(sessions)
        .set({ revokedAt: new Date(), revokedReason: event })
        .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
        .returning({ sessionId: sessions.sessionId });
      await this.audit.record(
        client,
        event,
        'SUCCESS',
        { userId, detail: { sessionsEnded: ended.length } },
        tx,
      );
    });
    // The database ended every session of the user; Redis must forget them too.
    await this.sessions.forgetUser(userId);
  }

  /**
   * Verifies username and password. A refusal is recorded (a wrong password also counts towards the lockout)
   * and always looks the same to the caller.
   */
  private async authenticate(
    username: string,
    password: string,
    via: 'login' | 'change-password' | 'change-mobile',
    client: ClientInfo,
  ) {
    const [row] = await this.db
      .select({ user: users, credential: credentials })
      .from(users)
      .innerJoin(credentials, eq(credentials.userId, users.userId))
      .where(eq(users.username, username))
      .limit(1);
    if (!row) {
      await verifyPassword(password, DUMMY_HASH);
      // No username: what was typed may be a password, typed into the wrong box.
      await this.recordFailure(
        client,
        undefined,
        'UNKNOWN_USER',
        via,
        undefined,
      );
      throw new UnauthorizedException('Invalid credentials');
    }
    const { userId } = row.user;

    // The attempt is counted before the slow hash check, in the statement that checks the lock, so parallel guesses
    // cannot all be checked: the one that reaches the limit locks the account and the rest find it locked. The counter
    // goes back to 0 when it locks, so once the lock has run out the user gets a fresh set of attempts.
    const locksNow = sql`${credentials.failedAttempts} + 1 >= ${MAX_FAILED_ATTEMPTS}`;
    const [attempt] = await this.audit.transaction(client, userId, (tx) =>
      tx
        .update(credentials)
        .set({
          failedAttempts: sql`CASE WHEN ${locksNow} THEN 0 ELSE ${credentials.failedAttempts} + 1 END`,
          lockedUntil: sql`CASE WHEN ${locksNow} THEN now() + make_interval(mins => ${LOCK_MINUTES}) ELSE ${credentials.lockedUntil} END`,
        })
        .where(
          and(
            eq(credentials.userId, userId),
            or(
              isNull(credentials.lockedUntil),
              lte(credentials.lockedUntil, sql`now()`),
            ),
          ),
        )
        .returning({
          locked: sql<boolean>`${credentials.lockedUntil} > now()`,
        }),
    );
    // A locked account still costs one hash check, so the time taken does not tell it apart.
    const passwordValid = await verifyPassword(
      password,
      (attempt && row.credential.passwordHash) || DUMMY_HASH,
    );
    const reason = !attempt
      ? 'LOCKED'
      : !passwordValid
        ? 'BAD_PASSWORD'
        : row.user.status !== 'ACTIVE'
          ? 'NOT_ACTIVE'
          : null;
    if (reason) {
      const lockedNow = reason === 'BAD_PASSWORD' && attempt!.locked;
      await this.recordFailure(
        client,
        username,
        reason,
        via,
        userId,
        lockedNow,
      );
      throw new UnauthorizedException('Invalid credentials');
    }
    // A hash of the old format or a lower cost is replaced now that the password is known (unless it changed meanwhile).
    const oldHash = row.credential.passwordHash!;
    const rehashed = needsRehash(oldHash) ? await hashPassword(password) : null;
    await this.audit.transaction(client, userId, async (tx) => {
      await tx
        .update(credentials)
        .set({ failedAttempts: 0, lockedUntil: null })
        .where(eq(credentials.userId, userId));
      if (rehashed) {
        await tx
          .update(credentials)
          .set({ passwordHash: rehashed })
          .where(
            and(
              eq(credentials.userId, userId),
              eq(credentials.passwordHash, oldHash),
            ),
          );
      }
    });
    return row;
  }

  /** LOGIN_FAILED, and ACCOUNT_LOCKED when this failure locked the account, commit together. */
  private recordFailure(
    client: ClientInfo,
    username: string | undefined,
    reason: string,
    via: string,
    userId: number | undefined,
    lockedNow = false,
  ): Promise<void> {
    return this.audit.transaction(client, userId, async (tx) => {
      if (lockedNow) {
        await this.audit.record(
          client,
          'ACCOUNT_LOCKED',
          'DENIED',
          { userId, detail: { lockMinutes: LOCK_MINUTES } },
          tx,
        );
      }
      await this.audit.record(
        client,
        'LOGIN_FAILED',
        'FAILURE',
        {
          userId,
          detail: { ...(username !== undefined && { username }), reason, via },
        },
        tx,
      );
    });
  }

  private async recentlyUsed(
    userId: number,
    newPassword: string,
  ): Promise<string | null> {
    const previous = await this.db
      .select({ hash: passwordHistory.passwordHash })
      .from(passwordHistory)
      .where(eq(passwordHistory.userId, userId))
      .orderBy(desc(passwordHistory.setAt))
      .limit(PASSWORD_HISTORY_DEPTH);
    const matches = await Promise.all(
      previous.map(({ hash }) => verifyPassword(newPassword, hash)),
    );
    return matches.some(Boolean)
      ? `The new password was used before. Choose one different from your last ${PASSWORD_HISTORY_DEPTH}`
      : null;
  }

  /** The user, if active, and one of the roles they may sign in under now: what select and a switch both check. */
  private async available(userId: number, assignmentId: number) {
    const [[user], assignments] = await Promise.all([
      this.db
        .select({
          userId: users.userId,
          fullName: users.fullName,
          passwordSetAt: credentials.passwordSetAt,
        })
        .from(users)
        .leftJoin(credentials, eq(credentials.userId, users.userId))
        .where(and(eq(users.userId, userId), eq(users.status, 'ACTIVE'))),
      this.assignmentsOf(userId),
    ]);
    const assignment = assignments.find((a) => a.assignmentId === assignmentId);
    return user && assignment ? { user, assignment } : undefined;
  }

  /** Roles the user may log in under: valid now, while the user is placed somewhere (Access management, master.data_assignment). */
  private async assignmentsOf(userId: number): Promise<Assignment[]> {
    const { rows } = await this.db.execute<Assignment>(sql`
      SELECT ${ASSIGNMENT_COLUMNS}
        FROM master.role_assignments ra
        JOIN master.roles r ON r.role_id = ra.role_id AND r.is_active
       WHERE ra.user_id = ${userId} AND ra.valid_during @> now()
         AND EXISTS (SELECT 1 FROM master.places_in_force(ra.user_id))
       ORDER BY ra.assignment_id`);
    return rows;
  }
}
