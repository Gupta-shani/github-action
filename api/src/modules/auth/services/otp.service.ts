import {
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Redis } from 'ioredis';
import type { Env } from '../../../config/env.js';
import { REDIS } from '../../../redis/redis.module.js';
import {
  SMS_SENDER,
  type SmsSender,
} from '../../../sms/services/sms-sender.js';
import { deriveKey } from '../utils/keys.js';

export const OTP_TTL_SECONDS = 300;
const OTP_DIGITS = 6;
const MAX_TRIES = 3;
export const RESEND_SECONDS = 60;
const MAX_PER_WINDOW = 5;
const LIMIT_WINDOW_SECONDS = 300;
/** Uses up a challenge (KEYS[1]) and ends its wait (KEYS[2]) only while that wait is still its own (holds its token, ARGV[1]). */
const CONSUME = `if redis.call('DEL', KEYS[1]) ~= 1 then return 0 end
if redis.call('GET', KEYS[2]) == ARGV[1] then redis.call('DEL', KEYS[2]) end
return 1`;

/** What an OTP is for: one sent for a password change never confirms a new mobile number, and the other way round. */
export type OtpPurpose = 'password' | 'mobile' | 'login';

export type OtpIssue =
  | { status: 'SENT'; token: string; reference: string }
  /** Signing in again within the minute: the OTP already sent still works, so no new one is sent. Seconds left on each. */
  | {
      status: 'PENDING';
      token: string;
      expiresInSeconds: number;
      resendInSeconds: number;
    }
  | { status: 'COOLDOWN' | 'LIMIT' | 'SEND_FAILED' };
export type OtpCheck =
  /** mobile: the number the OTP was sent to (a mobile change saves exactly that one). */
  | { outcome: 'OK'; mobile: string }
  | { outcome: 'EXPIRED' | 'MISMATCH' }
  | { outcome: 'WRONG'; triesLeft: number };

/**
 * One-time passwords for a password change, and for a new mobile number (sent to the new number). Only a keyed hash of the OTP is kept (in Redis, for five minutes), it can be
 * tried three times and used once, and a user gets a new one at most every minute and five in five minutes. The forgotten-password
 * page (issueInBackground) has its own allowance, so anyone asking there for someone else cannot block their password change.
 */
@Injectable()
export class OtpService {
  private readonly logger = new Logger(OtpService.name);

  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(SMS_SENDER) private readonly sms: SmsSender,
    config: ConfigService<Env, true>,
  ) {
    this.key = deriveKey(
      config.get('JWT_ACCESS_SECRET', { infer: true }),
      'otp',
    );
    this.fixedOtp = config.get('DEV_FIXED_OTP', { infer: true }) || null;
    if (this.fixedOtp) {
      this.logger.warn(
        'DEV_FIXED_OTP is set: every OTP is the same fixed code (development only)',
      );
    }
  }

  private readonly key: Buffer;
  private readonly fixedOtp: string | null;

  async issue(
    userId: number,
    mobile: string,
    purpose: OtpPurpose = 'password',
    local = false,
  ): Promise<OtpIssue> {
    // Each purpose has its own allowance: signing in, a new mobile number and a password change never hold each other up.
    const reserved = await this.reserve(
      userId,
      purpose === 'password' ? 'otp' : `otp-${purpose}`,
      purpose,
      mobile,
      local,
    );
    if (reserved.status === 'COOLDOWN' && purpose === 'login') {
      return (await this.pending(userId, mobile)) ?? reserved;
    }
    if (reserved.status !== 'READY') {
      return reserved;
    }
    const reference = await this.deliver(mobile, reserved);
    return reference === null
      ? { status: 'SEND_FAILED' }
      : { status: 'SENT', token: reserved.token, reference };
  }

  /**
   * Like issue, but answers as soon as the OTP is stored and sends the SMS afterwards, so how long the answer takes does
   * not depend on the SMS gateway (the forgotten-password page must not reveal whether an OTP was sent at all). `sent`
   * hears the gateway's reference, or null when sending failed (the OTP is then already removed).
   */
  async issueInBackground(
    userId: number,
    mobile: string,
    sent: (reference: string | null) => Promise<void>,
    local = false,
  ): Promise<
    { status: 'QUEUED'; token: string } | { status: 'COOLDOWN' | 'LIMIT' }
  > {
    const reserved = await this.reserve(
      userId,
      'otp-reset',
      'password',
      mobile,
      local,
    );
    if (reserved.status !== 'READY') {
      return reserved;
    }
    void this.deliver(mobile, reserved)
      .then(sent)
      .catch((error: unknown) =>
        this.logger.error(
          `Recording the OTP delivery failed: ${String(error)}`,
        ),
      );
    return { status: 'QUEUED', token: reserved.token };
  }

  /**
   * The sign-in OTP sent less than a minute ago, while it is still unused and was sent to this mobile. The cooldown key
   * holds its token, so a second sign-in (a reload, another tab, Back) goes on to it instead of being told to wait.
   */
  private async pending(
    userId: number,
    mobile: string,
  ): Promise<OtpIssue | null> {
    const cooldown = `otp-login-cooldown:${userId}`;
    const token = await this.redis.get(cooldown);
    if (!token) return null;
    const key = `otp:${token}`;
    const [[owner, purpose, sentTo], expires, resend] = await Promise.all([
      this.redis.hmget(key, 'userId', 'purpose', 'mobile'),
      this.redis.ttl(key),
      this.redis.ttl(cooldown),
    ]);
    if (
      Number(owner) !== userId ||
      purpose !== 'login' ||
      sentTo !== mobile ||
      expires <= 0
    )
      return null;
    return {
      status: 'PENDING',
      token,
      expiresInSeconds: expires,
      resendInSeconds: Math.max(resend, 1),
    };
  }

  /** Applies the per-user limits of one allowance, then stores a new OTP (only its keyed hash) for five minutes. */
  private async reserve(
    userId: number,
    allowance: 'otp' | 'otp-reset' | 'otp-mobile' | 'otp-login',
    purpose: OtpPurpose,
    mobile: string,
    local: boolean,
  ): Promise<
    | { status: 'READY'; token: string; otp: string; cooldown: string }
    | { status: 'COOLDOWN' | 'LIMIT' }
  > {
    const cooldown = `${allowance}-cooldown:${userId}`;
    const window = `${allowance}-window:${userId}`;
    const token = randomBytes(32).toString('base64url');
    // The wait holds the token of the OTP it belongs to: a second sign-in goes on to that OTP (see pending), and using an
    // older OTP never ends a newer one's wait (see consume).
    if (!(await this.redis.set(cooldown, token, 'EX', RESEND_SECONDS, 'NX'))) {
      return { status: 'COOLDOWN' };
    }
    // One transaction: the counter is created together with its expiry, so it can never outlive its window.
    const replies = await this.redis
      .multi()
      .set(window, 0, 'EX', LIMIT_WINDOW_SECONDS, 'NX')
      .incr(window)
      .exec();
    if (Number(replies?.[1]?.[1] ?? 0) > MAX_PER_WINDOW) {
      return { status: 'LIMIT' };
    }

    const otp =
      // The fixed development code is only for a person on this machine (see isLocalClient), never for a network caller.
      (local ? this.fixedOtp : null) ??
      String(randomInt(0, 10 ** OTP_DIGITS)).padStart(OTP_DIGITS, '0');
    const key = `otp:${token}`;
    await this.redis
      .multi()
      .hset(key, {
        userId,
        purpose,
        mobile,
        cooldown,
        hash: this.hash(token, otp),
        tries: 0,
      })
      .expire(key, OTP_TTL_SECONDS)
      .exec();
    return { status: 'READY', token, otp, cooldown };
  }

  /** Sends the SMS; the gateway's reference, or null after a failure, which removes the OTP so the user can retry at once. */
  private async deliver(
    mobile: string,
    { token, otp, cooldown }: { token: string; otp: string; cooldown: string },
  ): Promise<string | null> {
    try {
      return await this.sms.sendOtp(mobile, otp);
    } catch (error) {
      this.logger.error(
        `Sending the OTP failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      await this.redis.del(`otp:${token}`, cooldown);
      return null;
    }
  }

  /**
   * Checks the OTP and, when right, uses it up. With `keep` a right OTP stays (its tries still count), so the caller can
   * check more after it and then take it with consume. An OTP of another user or sent for another purpose never matches.
   */
  async verify(
    token: string,
    userId: number,
    otp: string,
    keep = false,
    purpose: OtpPurpose = 'password',
  ): Promise<OtpCheck> {
    const key = `otp:${token}`;
    const challenge = await this.redis.hgetall(key);
    if (!challenge['hash']) {
      return { outcome: 'EXPIRED' };
    }
    // OTPs stored before purposes existed were all for a password.
    if (
      Number(challenge['userId']) !== userId ||
      (challenge['purpose'] ?? 'password') !== purpose
    ) {
      return { outcome: 'MISMATCH' };
    }

    // The try is counted before the comparison, so parallel guesses cannot get past the limit.
    const tries = await this.redis.hincrby(key, 'tries', 1);
    if (tries > MAX_TRIES) {
      await this.redis.del(key);
      return { outcome: 'EXPIRED' };
    }
    if (
      !timingSafeEqual(
        Buffer.from(challenge['hash'], 'hex'),
        Buffer.from(this.hash(token, otp), 'hex'),
      )
    ) {
      if (tries === MAX_TRIES) {
        await this.redis.del(key);
      }
      return { outcome: 'WRONG', triesLeft: MAX_TRIES - tries };
    }
    return keep || (await this.consume(token))
      ? { outcome: 'OK', mobile: challenge['mobile'] ?? '' }
      : { outcome: 'EXPIRED' };
  }

  /** Whose OTP this token is (sign-in, step two, knows only the token); null when it is unknown or has run out. */
  async owner(token: string): Promise<number | null> {
    const userId = await this.redis.hget(`otp:${token}`, 'userId');
    return userId ? Number(userId) : null;
  }

  /**
   * Only the call that deletes the challenge may use it, so an OTP works once even when two requests race. A used OTP
   * also ends its one-minute wait: signing out and straight back in is not a resend. The five-minute limit still counts.
   */
  async consume(token: string): Promise<boolean> {
    const key = `otp:${token}`;
    const cooldown = await this.redis.hget(key, 'cooldown');
    // Every challenge names its wait; none means it is used up or ran out.
    if (!cooldown) return false;
    return (await this.redis.eval(CONSUME, 2, key, cooldown, token)) === 1;
  }

  private hash(token: string, otp: string): string {
    return createHmac('sha256', this.key)
      .update(`otp|${token}|${otp}`)
      .digest('hex');
  }
}
