import type { ConfigService } from '@nestjs/config';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OtpService } from './otp.service.js';

/** The few Redis commands the OTP service uses, kept in memory. */
class FakeRedis {
  readonly values = new Map<string, string | number>();
  readonly hashes = new Map<string, Record<string, string>>();
  readonly ttls = new Map<string, number>();

  async set(
    key: string,
    value: string | number,
    _ex: 'EX',
    seconds: number,
    _nx: 'NX',
  ) {
    if (this.values.has(key)) return null;
    this.values.set(key, value);
    this.ttls.set(key, seconds);
    return 'OK';
  }
  async incr(key: string) {
    const next = Number(this.values.get(key) ?? 0) + 1;
    this.values.set(key, next);
    return next;
  }
  multi() {
    const steps: (() => unknown)[] = [];
    const chain = {
      set: (
        key: string,
        value: number,
        ex: 'EX',
        seconds: number,
        nx: 'NX',
      ) => {
        steps.push(() => this.set(key, value, ex, seconds, nx));
        return chain;
      },
      incr: (key: string) => {
        steps.push(() => this.incr(key));
        return chain;
      },
      hset: (key: string, fields: Record<string, string | number>) => {
        steps.push(() =>
          this.hashes.set(
            key,
            Object.fromEntries(
              Object.entries(fields).map(([k, v]) => [k, String(v)]),
            ),
          ),
        );
        return chain;
      },
      expire: (key: string, seconds: number) => {
        steps.push(() => this.ttls.set(key, seconds));
        return chain;
      },
      exec: async () => {
        const replies: [null, unknown][] = [];
        for (const step of steps) replies.push([null, await step()]);
        return replies;
      },
    };
    return chain;
  }
  async get(key: string) {
    return this.values.has(key) ? String(this.values.get(key)) : null;
  }
  async ttl(key: string) {
    return this.values.has(key) || this.hashes.has(key)
      ? (this.ttls.get(key) ?? -1)
      : -2;
  }
  async hmget(key: string, ...fields: string[]) {
    return fields.map((field) => this.hashes.get(key)?.[field] ?? null);
  }
  async hgetall(key: string) {
    return { ...this.hashes.get(key) };
  }
  async hget(key: string, field: string) {
    return this.hashes.get(key)?.[field] ?? null;
  }
  async hincrby(key: string, field: string, by: number) {
    const hash = this.hashes.get(key)!;
    hash[field] = String(Number(hash[field]) + by);
    return Number(hash[field]);
  }
  async del(...keys: string[]) {
    return keys.filter(
      (key) => this.hashes.delete(key) || this.values.delete(key),
    ).length;
  }
  /** The one script the service runs (consume): delete the challenge, then its wait only while the wait holds its token. */
  async eval(
    _script: string,
    _keys: 2,
    challenge: string,
    cooldown: string,
    token: string,
  ) {
    if ((await this.del(challenge)) !== 1) return 0;
    if (this.values.get(cooldown) === token) this.values.delete(cooldown);
    return 1;
  }
}

describe('OtpService', () => {
  let redis: FakeRedis;
  let sent: { mobile: string; otp: string }[];
  let failSending: boolean;
  let service: OtpService;
  let fixedOtp = '';

  beforeEach(() => {
    redis = new FakeRedis();
    sent = [];
    failSending = false;
    fixedOtp = '';
    const sender = {
      sendOtp: async (mobile: string, otp: string) => {
        if (failSending) throw new Error('gateway down');
        sent.push({ mobile, otp });
        return 'ref-1';
      },
    };
    service = build(sender);
  });

  const build = (sender: {
    sendOtp: (mobile: string, otp: string) => Promise<string>;
  }) =>
    new OtpService(redis as never, sender, {
      get: (key: string) =>
        key === 'DEV_FIXED_OTP' ? fixedOtp : 'k'.repeat(32),
    } as unknown as ConfigService<never, true>);

  const issue = async (userId = 5, local = true) => {
    const result = await service.issue(userId, '9000000002', 'password', local);
    if (result.status !== 'SENT')
      throw new Error(`expected SENT, got ${result.status}`);
    return { token: result.token, otp: sent.at(-1)!.otp };
  };
  const forgetThrottles = (userId = 5) => {
    redis.values.delete(`otp-cooldown:${userId}`);
  };

  it('sends a 6-digit OTP to the mobile and stores only a keyed hash that expires in five minutes', async () => {
    const { token, otp } = await issue();
    expect(otp).toMatch(/^\d{6}$/);
    expect(sent[0]!.mobile).toBe('9000000002');
    const stored = redis.hashes.get(`otp:${token}`)!;
    expect(stored['hash']).toMatch(/^[0-9a-f]{64}$/);
    expect(stored['hash']).not.toBe(otp);
    expect(redis.ttls.get(`otp:${token}`)).toBe(300);
  });

  it('sends the fixed development OTP when one is set, and checks it like any other', async () => {
    fixedOtp = '123456';
    service = build({
      sendOtp: async (mobile, otp) => {
        sent.push({ mobile, otp });
        return 'ref-1';
      },
    });
    const { token, otp } = await issue();
    expect(otp).toBe('123456');
    expect(await service.verify(token, 5, '654321')).toEqual({
      outcome: 'WRONG',
      triesLeft: 2,
    });
    expect(await service.verify(token, 5, '123456')).toMatchObject({
      outcome: 'OK',
    });
  });

  it('never uses the fixed development OTP for a caller that is not on this machine', async () => {
    fixedOtp = '123456';
    service = build({
      sendOtp: async (mobile, otp) => {
        sent.push({ mobile, otp });
        return 'ref-1';
      },
    });
    const { otp } = await issue(5, false);
    expect(otp).toMatch(/^\d{6}$/);
    expect(otp).not.toBe('123456');
  });

  it('accepts the right OTP once', async () => {
    const { token, otp } = await issue();
    expect(await service.verify(token, 5, otp)).toMatchObject({
      outcome: 'OK',
    });
    expect(await service.verify(token, 5, otp)).toEqual({ outcome: 'EXPIRED' });
  });

  it('allows three tries and then the OTP is gone, even for the right code', async () => {
    const { token, otp } = await issue();
    const wrong = otp === '000000' ? '111111' : '000000';
    expect(await service.verify(token, 5, wrong)).toEqual({
      outcome: 'WRONG',
      triesLeft: 2,
    });
    expect(await service.verify(token, 5, wrong)).toEqual({
      outcome: 'WRONG',
      triesLeft: 1,
    });
    expect(await service.verify(token, 5, wrong)).toEqual({
      outcome: 'WRONG',
      triesLeft: 0,
    });
    expect(await service.verify(token, 5, otp)).toEqual({ outcome: 'EXPIRED' });
  });

  it("refuses another user's token without using it up", async () => {
    const { token, otp } = await issue(5);
    expect(await service.verify(token, 6, otp)).toEqual({
      outcome: 'MISMATCH',
    });
    expect(await service.verify(token, 5, otp)).toMatchObject({
      outcome: 'OK',
    });
  });

  it('treats an unknown or expired token as expired', async () => {
    expect(
      await service.verify('nothing'.padEnd(43, 'x'), 5, '123456'),
    ).toEqual({ outcome: 'EXPIRED' });
  });

  it('refuses a second OTP within a minute', async () => {
    await issue();
    expect((await service.issue(5, '9000000002')).status).toBe('COOLDOWN');
    forgetThrottles();
    expect((await service.issue(5, '9000000002')).status).toBe('SENT');
  });

  it('refuses a sixth OTP within five minutes', async () => {
    for (let i = 0; i < 5; i++) {
      await issue();
      forgetThrottles();
    }
    expect((await service.issue(5, '9000000002')).status).toBe('LIMIT');
  });

  it('answers before the SMS is sent in the background, then reports the reference', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    service = build({
      sendOtp: async (mobile, otp) => {
        await gate;
        sent.push({ mobile, otp });
        return 'ref-bg';
      },
    });
    const heard: (string | null)[] = [];
    const result = await service.issueInBackground(
      5,
      '9000000002',
      async (ref) => {
        heard.push(ref);
      },
    );
    expect(result.status).toBe('QUEUED');
    expect(sent).toHaveLength(0);
    release();
    await vi.waitFor(() => expect(heard).toEqual(['ref-bg']));
    const token = (result as { token: string }).token;
    expect(await service.verify(token, 5, sent[0]!.otp)).toMatchObject({
      outcome: 'OK',
    });
  });

  it('removes a background OTP whose SMS failed, reports null, and lets the user retry at once', async () => {
    failSending = true;
    const heard: (string | null)[] = [];
    const result = await service.issueInBackground(
      5,
      '9000000002',
      async (ref) => {
        heard.push(ref);
      },
    );
    expect(result.status).toBe('QUEUED');
    await vi.waitFor(() => expect(heard).toEqual([null]));
    expect(redis.hashes.size).toBe(0);
    expect(
      (await service.issueInBackground(5, '9000000002', async () => {})).status,
    ).toBe('QUEUED');
  });

  it('gives the forgotten-password page its own limits, so asking there cannot block a password change', async () => {
    const background = () =>
      service.issueInBackground(5, '9000000002', async () => {});
    expect((await background()).status).toBe('QUEUED');
    expect((await background()).status).toBe('COOLDOWN');
    for (let i = 0; i < 4; i++) {
      redis.values.delete('otp-reset-cooldown:5');
      expect((await background()).status).toBe('QUEUED');
    }
    redis.values.delete('otp-reset-cooldown:5');
    expect((await background()).status).toBe('LIMIT');
    expect((await service.issue(5, '9000000002')).status).toBe('SENT');
    expect((await service.issue(5, '9000000002')).status).toBe('COOLDOWN');
  });

  it('keeps the five-minute counter with its expiry', async () => {
    await issue();
    expect(redis.values.get('otp-window:5')).toBe(1);
    expect(redis.ttls.get('otp-window:5')).toBe(300);
  });

  it('ends the one-minute wait once the OTP is used, so signing out and back in gets a new OTP at once', async () => {
    const { token, otp } = await service
      .issue(5, '9000000002', 'login')
      .then((r) => ({
        token: (r as { token: string }).token,
        otp: sent.at(-1)!.otp,
      }));
    expect(await service.issue(5, '9000000002', 'login')).toEqual({
      status: 'PENDING',
      token,
      expiresInSeconds: 300,
      resendInSeconds: 60,
    });
    expect(await service.verify(token, 5, otp, false, 'login')).toMatchObject({
      outcome: 'OK',
    });
    expect((await service.issue(5, '9000000002', 'login')).status).toBe('SENT');
  });

  it('signing in again within the minute goes on to the sign-in OTP already sent, sending no new one', async () => {
    const first = await service.issue(5, '9000000002', 'login');
    const sms = sent.length;
    const again = await service.issue(5, '9000000002', 'login');
    expect(again).toMatchObject({
      status: 'PENDING',
      token: (first as { token: string }).token,
    });
    expect(sent.length).toBe(sms);
    // Not for another number (the mobile changed in between), and not for the other purposes.
    expect((await service.issue(5, '9000000003', 'login')).status).toBe(
      'COOLDOWN',
    );
    await service.issue(5, '9000000002');
    expect((await service.issue(5, '9000000002')).status).toBe('COOLDOWN');
  });

  it('keeps the one-minute wait for sign-in once its OTP was used up by wrong tries', async () => {
    const { token } = (await service.issue(5, '9000000002', 'login')) as {
      token: string;
    };
    for (let i = 0; i < 3; i++)
      await service.verify(token, 5, '000000x', false, 'login');
    expect((await service.issue(5, '9000000002', 'login')).status).toBe(
      'COOLDOWN',
    );
  });

  it('keeps the five-minute limit when each OTP is used', async () => {
    for (let i = 0; i < 5; i++) {
      const { token, otp } = await issue();
      expect(await service.verify(token, 5, otp)).toMatchObject({
        outcome: 'OK',
      });
    }
    expect((await service.issue(5, '9000000002')).status).toBe('LIMIT');
  });

  it('keeps the one-minute wait after a wrong OTP', async () => {
    const { token } = await issue();
    expect(await service.verify(token, 5, '000000x')).toMatchObject({
      outcome: 'WRONG',
    });
    expect((await service.issue(5, '9000000002')).status).toBe('COOLDOWN');
  });

  it('with keep, leaves a right OTP for consume, which uses it once', async () => {
    const { token, otp } = await issue();
    expect(await service.verify(token, 5, otp, true)).toMatchObject({
      outcome: 'OK',
    });
    expect(await service.consume(token)).toBe(true);
    expect(await service.consume(token)).toBe(false);
    expect(await service.verify(token, 5, otp)).toEqual({ outcome: 'EXPIRED' });
  });

  it('ends the wait of the OTP used, never the wait of a newer one', async () => {
    const first = await issue();
    expect(redis.values.get('otp-cooldown:5')).toBe(first.token);
    // A minute later a second OTP is sent: the wait is now the second one's.
    forgetThrottles();
    const second = await issue();
    expect(await service.verify(first.token, 5, first.otp)).toMatchObject({
      outcome: 'OK',
    });
    expect(redis.values.get('otp-cooldown:5')).toBe(second.token);
    expect((await service.issue(5, '9000000002')).status).toBe('COOLDOWN');
    // Using the second one ends its own wait.
    expect(await service.verify(second.token, 5, second.otp)).toMatchObject({
      outcome: 'OK',
    });
    expect(redis.values.has('otp-cooldown:5')).toBe(false);
  });

  it('leaves nothing valid behind when sending fails, and lets the user retry at once', async () => {
    failSending = true;
    expect((await service.issue(5, '9000000002')).status).toBe('SEND_FAILED');
    expect(redis.hashes.size).toBe(0);
    failSending = false;
    expect((await service.issue(5, '9000000002')).status).toBe('SENT');
  });

  it('binds a mobile-change OTP to its purpose and to the number it went to', async () => {
    const result = await service.issue(5, '9876543210', 'mobile');
    if (result.status !== 'SENT') throw new Error(result.status);
    const otp = sent.at(-1)!.otp;
    expect(sent.at(-1)!.mobile).toBe('9876543210');
    // Not usable as a password-change OTP (the default purpose), and the try is not spent.
    expect(await service.verify(result.token, 5, otp)).toEqual({
      outcome: 'MISMATCH',
    });
    expect(await service.verify(result.token, 5, otp, false, 'mobile')).toEqual(
      { outcome: 'OK', mobile: '9876543210' },
    );
  });

  it('never lets a password-change OTP confirm a new mobile number', async () => {
    const { token, otp } = await issue();
    expect(await service.verify(token, 5, otp, false, 'mobile')).toEqual({
      outcome: 'MISMATCH',
    });
    expect(await service.verify(token, 5, otp)).toEqual({
      outcome: 'OK',
      mobile: '9000000002',
    });
  });

  it('gives a new mobile number its own limits, so asking for one cannot block a password change', async () => {
    await service.issue(5, '9876543210', 'mobile');
    expect((await service.issue(5, '9000000002')).status).toBe('SENT');
    expect((await service.issue(5, '9876543210', 'mobile')).status).toBe(
      'COOLDOWN',
    );
  });

  it('a sign-in OTP has its own limits and purpose, and its token tells whose it is', async () => {
    await service.issue(5, '9000000002');
    const result = await service.issue(5, '9000000002', 'login');
    if (result.status !== 'SENT') throw new Error(result.status);
    expect(await service.owner(result.token)).toBe(5);
    expect(await service.owner('x'.repeat(43))).toBeNull();
    // Not usable for a password change; usable once for the sign-in.
    expect(await service.verify(result.token, 5, sent.at(-1)!.otp)).toEqual({
      outcome: 'MISMATCH',
    });
    expect(
      await service.verify(result.token, 5, sent.at(-1)!.otp, false, 'login'),
    ).toMatchObject({ outcome: 'OK' });
    expect(await service.owner(result.token)).toBeNull();
    // Using the sign-in OTP ends only its own wait; the password-change OTP still waits its minute.
    expect((await service.issue(5, '9000000002', 'login')).status).toBe('SENT');
    expect((await service.issue(5, '9000000002')).status).toBe('COOLDOWN');
  });
});
