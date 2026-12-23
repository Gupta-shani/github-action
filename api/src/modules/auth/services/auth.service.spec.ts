import { randomBytes, scryptSync } from 'node:crypto';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientInfo } from '../decorators/client-info.js';
import { hashPassword } from '../utils/password.js';
import { AuthService } from './auth.service.js';

const CURRENT = 'Ganga-River-Lotus-81';
const NEW = 'Mango-Tree-Monsoon-47';
const client = { requestId: 'r1' } as ClientInfo;

/** A drizzle query that answers `result` when awaited, whatever is chained on it; `set` values are kept. */
const query = (result: unknown, sets: object[] = []): unknown => {
  const self: unknown = new Proxy(() => undefined, {
    get: (_, key) =>
      key === 'then'
        ? (ok: (v: unknown) => void, fail: (e: unknown) => void) =>
            Promise.resolve(result).then(ok, fail)
        : key === 'set'
          ? (values: object) => (sets.push(values), self)
          : () => self,
  });
  return self;
};

let currentHash: string;
beforeAll(async () => {
  currentHash = await hashPassword(CURRENT);
});

describe('AuthService', () => {
  let selects: unknown[];
  let reservations: unknown[];
  let sets: object[];
  let events: { type: string; detail: Record<string, unknown> | undefined }[];
  let otp: {
    verify: ReturnType<typeof vi.fn>;
    consume: ReturnType<typeof vi.fn>;
    issue: ReturnType<typeof vi.fn>;
    owner: ReturnType<typeof vi.fn>;
  };
  let sessions: {
    grant: ReturnType<typeof vi.fn>;
    forgetUser: ReturnType<typeof vi.fn>;
  };
  let jwtPayload: object;
  let service: AuthService;

  const row = (status = 'ACTIVE') => ({
    user: {
      userId: 5,
      username: 'sanjay.verma',
      status,
      mobile: '9000000004',
      fullName: 'Sanjay',
    },
    credential: { userId: 5, passwordHash: currentHash, mustReset: false },
  });

  beforeEach(() => {
    selects = [];
    reservations = [];
    sets = [];
    events = [];
    otp = {
      verify: vi.fn(async () => ({ outcome: 'OK' })),
      consume: vi.fn(async () => true),
      issue: vi.fn(async () => ({
        status: 'SENT',
        token: 't'.repeat(43),
        reference: 'ref',
      })),
      owner: vi.fn(async () => 5),
    };
    sessions = {
      grant: vi.fn(async () => ({ sessionToken: 't' })),
      forgetUser: vi.fn(async () => undefined),
    };
    jwtPayload = { sub: '5', typ: 'select', jti: 'j', iat: 1_000 };
    const tx = {
      select: () => query(selects.shift() ?? []),
      update: () =>
        query(reservations.length ? reservations.shift() : [], sets),
      insert: () => query(undefined),
      execute: async () => ({ rows: [] }),
    };
    const db = {
      select: () => query(selects.shift() ?? []),
      execute: async () => ({ rows: [{ assignmentId: 1 }] }),
    };
    service = new AuthService(
      db as never,
      { del: async () => 1 } as never,
      { verifyAsync: async () => jwtPayload } as never,
      {
        transaction: (
          _c: unknown,
          _u: unknown,
          work: (t: unknown) => unknown,
        ) => work(tx),
        record: async (
          _c: unknown,
          type: string,
          _o: unknown,
          options?: { detail?: Record<string, unknown> },
        ) => void events.push({ type, detail: options?.detail }),
      } as never,
      sessions as never,
      otp as never,
    );
  });

  const types = () => events.map((e) => e.type);

  describe('sign-in attempts (authenticate)', () => {
    const login = (password: string) =>
      service.login({ username: 'sanjay.verma', password } as never, client);

    it('counts the attempt before the password check: a locked account is refused even with the right password', async () => {
      selects.push([row()]);
      reservations.push([]);
      await expect(login(CURRENT)).rejects.toThrow(
        new UnauthorizedException('Invalid credentials'),
      );
      expect(events).toEqual([
        {
          type: 'LOGIN_FAILED',
          detail: { username: 'sanjay.verma', reason: 'LOCKED', via: 'login' },
        },
      ]);
    });

    it('records the lock when the failed attempt reaches the limit', async () => {
      selects.push([row()]);
      reservations.push([{ locked: true }]);
      await expect(login('wrong-password')).rejects.toThrow(
        'Invalid credentials',
      );
      expect(types()).toEqual(['ACCOUNT_LOCKED', 'LOGIN_FAILED']);
      expect(events[1]!.detail).toMatchObject({ reason: 'BAD_PASSWORD' });
    });

    it('counts a wrong password without locking below the limit', async () => {
      selects.push([row()]);
      reservations.push([{ locked: false }]);
      await expect(login('wrong-password')).rejects.toThrow(
        'Invalid credentials',
      );
      expect(types()).toEqual(['LOGIN_FAILED']);
    });

    it('refuses an inactive account the same way', async () => {
      selects.push([row('INACTIVE')]);
      reservations.push([{ locked: false }]);
      await expect(login(CURRENT)).rejects.toThrow('Invalid credentials');
      expect(events[0]!.detail).toMatchObject({ reason: 'NOT_ACTIVE' });
    });

    it('clears the counter and any lock after the right password', async () => {
      selects.push([row()]);
      reservations.push([{ locked: true }]);
      await expect(login(CURRENT)).resolves.toMatchObject({ status: 'OTP' });
      expect(sets[1]).toEqual({ failedAttempts: 0, lockedUntil: null });
    });

    it('refuses an unknown username without touching any counter, and does not keep what was typed', async () => {
      await expect(login(CURRENT)).rejects.toThrow('Invalid credentials');
      expect(sets).toEqual([]);
      expect(events[0]!.detail).toEqual({
        reason: 'UNKNOWN_USER',
        via: 'login',
      });
    });

    it('re-hashes a password of the old format at the next right sign-in', async () => {
      const salt = randomBytes(16);
      const old = `${salt.toString('hex')}:${scryptSync(CURRENT, salt, 64).toString('hex')}`;
      const legacy = row();
      legacy.credential.passwordHash = old;
      selects.push([legacy]);
      reservations.push([{ locked: false }]);
      await expect(login(CURRENT)).resolves.toMatchObject({ status: 'OTP' });
      expect(sets[2]).toEqual({
        passwordHash: expect.stringMatching(/^scrypt\$131072\$8\$1\$/),
      });
    });

    it('leaves a current hash alone', async () => {
      selects.push([row()]);
      reservations.push([{ locked: false }]);
      await login(CURRENT);
      expect(sets.some((values) => 'passwordHash' in values)).toBe(false);
    });
  });

  describe('resetPassword', () => {
    const reset = (newPassword: string) =>
      service.resetPassword(
        {
          username: 'sanjay.verma',
          newPassword,
          otpToken: 'tok',
          otp: '123456',
        } as never,
        client,
      );

    it('checks the OTP before saying anything about the current password', async () => {
      selects.push([row()]);
      otp.verify.mockResolvedValueOnce({ outcome: 'EXPIRED' });
      await expect(reset(CURRENT)).rejects.toThrow(
        new BadRequestException(
          'The OTP has expired or is not valid. Request a new one.',
        ),
      );
      expect(types()).toEqual(['PASSWORD_OTP_FAILED']);
      expect(selects).toEqual([]);
    });

    it('after a right OTP refuses the current password and keeps the OTP for another try', async () => {
      selects.push([row()], []);
      await expect(reset(CURRENT)).rejects.toThrow(
        'The new password must differ from the current one',
      );
      expect(otp.verify).toHaveBeenCalledWith('tok', 5, '123456', true);
      expect(otp.consume).not.toHaveBeenCalled();
    });

    it('refuses a short password before the OTP or the account is looked at', async () => {
      await expect(reset('short')).rejects.toThrow(BadRequestException);
      expect(otp.verify).not.toHaveBeenCalled();
    });

    it('refuses an unknown username like a wrong token', async () => {
      await expect(reset(NEW)).rejects.toThrow(
        'The OTP has expired or is not valid. Request a new one.',
      );
      expect(otp.verify).not.toHaveBeenCalled();
    });

    it('takes the OTP and saves the password', async () => {
      selects.push([row()], []);
      await reset(NEW);
      expect(otp.consume).toHaveBeenCalledWith('tok');
      expect(types()).toEqual(['PASSWORD_OTP_VERIFIED', 'PASSWORD_RESET']);
      expect(sessions.forgetUser).toHaveBeenCalledWith(5);
    });

    it('saves nothing when another request took the OTP first', async () => {
      selects.push([row()], []);
      otp.consume.mockResolvedValueOnce(false);
      await expect(reset(NEW)).rejects.toThrow(
        'The OTP has expired or is not valid. Request a new one.',
      );
      expect(types()).toEqual(['PASSWORD_RESET_DENIED']);
    });
  });

  describe('select', () => {
    const select = () =>
      service.select(
        { selectionToken: 'jwt', assignmentId: 1 } as never,
        client,
      );

    it('refuses a selection token issued before the latest password change', async () => {
      selects.push([
        { userId: 5, fullName: 'Sanjay', passwordSetAt: new Date(2_000_000) },
      ]);
      await expect(select()).rejects.toThrow(UnauthorizedException);
      expect(events[0]!.detail).toMatchObject({
        reason: 'PASSWORD_CHANGED_SINCE',
      });
      expect(sessions.grant).not.toHaveBeenCalled();
    });

    it('accepts a selection token issued after it', async () => {
      selects.push([
        { userId: 5, fullName: 'Sanjay', passwordSetAt: new Date(500_000) },
      ]);
      await expect(select()).resolves.toMatchObject({ status: 'OK' });
    });
  });

  describe('My profile: a new mobile number', () => {
    const me = [{ username: 'sanjay.verma', mobile: '9000000004' }];
    let issue: ReturnType<typeof vi.fn>;
    beforeEach(() => {
      issue = vi.fn(async () => ({
        status: 'SENT',
        token: 't'.repeat(43),
        reference: 'ref',
      }));
      (otp as unknown as { issue: unknown }).issue = issue;
    });
    const ask = (mobile: string, currentPassword = CURRENT) =>
      service.requestMobileOtp(5, { mobile, currentPassword }, client);

    it('refuses a wrong current password with a 400 (a 401 would make the page send it again) and sends nothing', async () => {
      selects.push(me, [row()]);
      reservations.push([{ locked: false }]);
      await expect(ask('9876543210', 'wrong-password')).rejects.toThrow(
        BadRequestException,
      );
      expect(issue).not.toHaveBeenCalled();
      expect(events[0]).toMatchObject({
        type: 'LOGIN_FAILED',
        detail: { reason: 'BAD_PASSWORD', via: 'change-mobile' },
      });
    });

    it('refuses the number the user already has', async () => {
      selects.push(me, [row()]);
      reservations.push([{ locked: false }]);
      await expect(ask('9000000004')).rejects.toThrow(
        'This is already your mobile number',
      );
      expect(issue).not.toHaveBeenCalled();
    });

    it("refuses another active user's number before sending an OTP", async () => {
      selects.push(me, [row()], [{ id: 9 }]);
      reservations.push([{ locked: false }]);
      await expect(ask('9876543210')).rejects.toThrow(
        'That mobile number is already used by another active user',
      );
      expect(issue).not.toHaveBeenCalled();
    });

    it('sends the OTP to the NEW number, for the mobile purpose, and records it masked', async () => {
      selects.push(me, [row()], []);
      reservations.push([{ locked: false }]);
      await expect(ask('9876543210')).resolves.toMatchObject({
        mobileHint: expect.stringContaining('10'),
        expiresInSeconds: 300,
      });
      expect(issue).toHaveBeenCalledWith(5, '9876543210', 'mobile', false);
      expect(events.at(-1)).toMatchObject({ type: 'MOBILE_OTP_SENT' });
      expect(JSON.stringify(events.at(-1)!.detail)).not.toContain('9876543210');
    });

    it('saves the number the OTP was sent to, after the OTP of the mobile purpose is right', async () => {
      otp.verify.mockResolvedValueOnce({ outcome: 'OK', mobile: '9876543210' });
      selects.push([{ mobile: '9000000004' }]);
      await expect(
        service.changeMobile(
          { userId: 5, sessionId: 's' },
          { otpToken: 't'.repeat(43), otp: '123456' },
          client,
        ),
      ).resolves.toEqual({ mobile: '9876543210' });
      expect(otp.verify).toHaveBeenCalledWith(
        't'.repeat(43),
        5,
        '123456',
        false,
        'mobile',
      );
      expect(sets).toContainEqual({ mobile: '9876543210' });
      expect(types()).toEqual(['MOBILE_CHANGED']);
    });

    it('changes nothing on a wrong OTP and says how many tries are left', async () => {
      otp.verify.mockResolvedValueOnce({ outcome: 'WRONG', triesLeft: 2 });
      await expect(
        service.changeMobile(
          { userId: 5, sessionId: 's' },
          { otpToken: 't'.repeat(43), otp: '000000' },
          client,
        ),
      ).rejects.toThrow('Incorrect OTP. 2 tries left.');
      expect(sets).toEqual([]);
      expect(types()).toEqual(['MOBILE_OTP_FAILED']);
    });
  });

  describe('sign-in OTP (every sign-in, web and app)', () => {
    const login = () =>
      service.login(
        { username: 'sanjay.verma', password: CURRENT } as never,
        client,
      );
    const second = (code = '123456') =>
      service.loginOtp(
        { otpToken: 't'.repeat(43), otp: code } as never,
        client,
      );

    it('a right password opens nothing yet: an OTP goes to the registered mobile, of the sign-in purpose', async () => {
      selects.push([row()]);
      reservations.push([{ locked: false }]);
      await expect(login()).resolves.toEqual({
        status: 'OTP',
        otpToken: 't'.repeat(43),
        mobileHint: expect.stringContaining('04'),
        expiresInSeconds: 300,
        resendInSeconds: 60,
      });
      expect(otp.issue).toHaveBeenCalledWith(5, '9000000004', 'login', false);
      expect(sessions.grant).not.toHaveBeenCalled();
      expect(types()).toEqual(['LOGIN_OTP_SENT']);
    });

    it('lets the fixed development OTP be used only when the sign-in comes from this machine', async () => {
      selects.push([row()]);
      reservations.push([{ locked: false }]);
      await service.login(
        { username: 'sanjay.verma', password: CURRENT } as never,
        { ...client, ip: '127.0.0.1' },
      );
      expect(otp.issue).toHaveBeenCalledWith(5, '9000000004', 'login', true);
    });

    it('signing in again within the minute goes on to the OTP already sent, with the seconds left, and sends none', async () => {
      selects.push([row()]);
      reservations.push([{ locked: false }]);
      otp.issue.mockResolvedValueOnce({
        status: 'PENDING',
        token: 'p'.repeat(43),
        expiresInSeconds: 260,
        resendInSeconds: 20,
      } as never);
      await expect(login()).resolves.toEqual({
        status: 'OTP',
        otpToken: 'p'.repeat(43),
        mobileHint: expect.stringContaining('04'),
        expiresInSeconds: 260,
        resendInSeconds: 20,
      });
      expect(types()).toEqual(['LOGIN_OTP_PENDING']);
    });

    it('refuses a sign-in when no OTP can be sent: no valid mobile', async () => {
      const noMobile = row();
      noMobile.user.mobile = '123';
      selects.push([noMobile]);
      reservations.push([{ locked: false }]);
      await expect(login()).rejects.toThrow(
        'No valid mobile number is registered',
      );
      expect(otp.issue).not.toHaveBeenCalled();
      expect(events[0]).toMatchObject({
        type: 'LOGIN_DENIED',
        detail: { reason: 'NO_VALID_MOBILE' },
      });
    });

    it('a forced password change still comes first (its page has its own OTP)', async () => {
      const reset = row();
      reset.credential.mustReset = true;
      selects.push([reset]);
      reservations.push([{ locked: false }]);
      await expect(login()).resolves.toEqual({ status: 'RESET_REQUIRED' });
      expect(otp.issue).not.toHaveBeenCalled();
    });

    it('step two: the right OTP of the sign-in purpose opens the session and records the sign-in time', async () => {
      selects.push([row()]);
      await expect(second()).resolves.toMatchObject({
        status: 'OK',
        sessionToken: 't',
      });
      expect(otp.verify).toHaveBeenCalledWith(
        't'.repeat(43),
        5,
        '123456',
        false,
        'login',
      );
      expect(sets.some((v) => 'lastLoginAt' in v)).toBe(true);
      expect(sessions.grant).toHaveBeenCalled();
    });

    it('step two: a wrong OTP opens nothing and says how many tries are left', async () => {
      selects.push([row()]);
      otp.verify.mockResolvedValueOnce({ outcome: 'WRONG', triesLeft: 1 });
      await expect(second('000000')).rejects.toThrow(
        'Incorrect OTP. 1 try left.',
      );
      expect(sessions.grant).not.toHaveBeenCalled();
      expect(events[0]).toMatchObject({
        type: 'LOGIN_OTP_FAILED',
        detail: { reason: 'WRONG', triesLeft: 1 },
      });
    });

    it('step two: an unknown or used-up token is refused without checking any code', async () => {
      otp.owner.mockResolvedValueOnce(null);
      await expect(second()).rejects.toThrow(
        'The OTP has expired or is not valid',
      );
      expect(otp.verify).not.toHaveBeenCalled();
      expect(sessions.grant).not.toHaveBeenCalled();
    });

    it('step two: a person deactivated between the steps is refused', async () => {
      selects.push([]);
      await expect(second()).rejects.toThrow(UnauthorizedException);
      expect(otp.verify).not.toHaveBeenCalled();
      expect(sessions.grant).not.toHaveBeenCalled();
      expect(events[0]).toMatchObject({
        type: 'LOGIN_OTP_FAILED',
        detail: { reason: 'INACTIVE' },
      });
    });

    it('step two: an account locked between the steps is refused, and the OTP is not used up', async () => {
      const locked = row();
      Object.assign(locked.credential, {
        lockedUntil: new Date(Date.now() + 60_000),
      });
      selects.push([locked]);
      await expect(second()).rejects.toThrow(UnauthorizedException);
      expect(otp.verify).not.toHaveBeenCalled();
      expect(sessions.grant).not.toHaveBeenCalled();
      expect(events[0]).toMatchObject({
        type: 'LOGIN_OTP_FAILED',
        detail: { reason: 'LOCKED' },
      });
    });

    it('step two: a lock that has run out does not stop the sign-in', async () => {
      const unlocked = row();
      Object.assign(unlocked.credential, {
        lockedUntil: new Date(Date.now() - 60_000),
      });
      selects.push([unlocked]);
      await expect(second()).resolves.toMatchObject({ status: 'OK' });
    });

    it('step two: told to change the password between the steps, says so (recorded) without using up the OTP', async () => {
      const reset = row();
      reset.credential.mustReset = true;
      selects.push([reset]);
      await expect(second()).resolves.toEqual({ status: 'RESET_REQUIRED' });
      expect(otp.verify).not.toHaveBeenCalled();
      expect(sessions.grant).not.toHaveBeenCalled();
      expect(events[0]).toMatchObject({
        type: 'LOGIN_DENIED',
        detail: { reason: 'PASSWORD_RESET_REQUIRED' },
      });
    });
  });
});
