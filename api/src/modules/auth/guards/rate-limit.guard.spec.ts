import { type ExecutionContext, HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AuthAudit } from '../services/auth-audit.service.js';
import { RateLimitGuard } from './rate-limit.guard.js';

const LIMIT = 3;

/** The few Redis commands the guard uses, kept in memory. */
class FakeRedis {
  readonly counters = new Map<string, number>();
  readonly ttls = new Map<string, number>();
  transactions = 0;
  async set(key: string, value: number, _ex: 'EX', seconds: number, _nx: 'NX') {
    if (this.counters.has(key)) return null;
    this.counters.set(key, value);
    this.ttls.set(key, seconds);
    return 'OK';
  }
  async incr(key: string) {
    const next = (this.counters.get(key) ?? 0) + 1;
    this.counters.set(key, next);
    return next;
  }
  /** MULTI/EXEC: the queued commands run together and answer [error, reply] pairs. */
  multi() {
    const steps: (() => Promise<unknown>)[] = [];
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
      exec: async () => {
        this.transactions++;
        const replies: [null, unknown][] = [];
        for (const step of steps) replies.push([null, await step()]);
        return replies;
      },
    };
    return chain;
  }
  async ttl(key: string) {
    return this.ttls.get(key) ?? -2;
  }
}

describe('RateLimitGuard', () => {
  let redis: FakeRedis;
  let events: string[];
  let headers: Record<string, unknown>;
  let guard: RateLimitGuard;

  beforeEach(() => {
    redis = new FakeRedis();
    events = [];
    headers = {};
    guard = new RateLimitGuard(
      redis as never,
      { get: () => LIMIT } as unknown as ConfigService<never, true>,
      {
        record: async (_client: unknown, type: string) =>
          void events.push(type),
      } as unknown as AuthAudit,
    );
  });

  const call = (ip: string, path = '/auth/login') =>
    guard.canActivate({
      switchToHttp: () => ({
        getRequest: () => ({
          method: 'POST',
          routeOptions: { url: path },
          ip,
          headers: {},
        }),
        getResponse: () => ({
          header: (name: string, value: unknown) => (headers[name] = value),
        }),
      }),
    } as unknown as ExecutionContext);

  it('allows the limit and refuses the next call with 429 and Retry-After', async () => {
    for (let i = 0; i < LIMIT; i++)
      await expect(call('1.1.1.1')).resolves.toBe(true);
    await expect(call('1.1.1.1')).rejects.toSatisfy(
      (e: HttpException) => e.getStatus() === 429,
    );
    expect(headers['Retry-After']).toBe(60);
  });

  it('creates and counts the counter in one transaction, so it always carries its expiry', async () => {
    await call('1.1.1.1');
    await call('1.1.1.1');
    expect(redis.transactions).toBe(2);
    expect(redis.counters.get('rate:POST /auth/login:1.1.1.1')).toBe(2);
    expect(redis.ttls.get('rate:POST /auth/login:1.1.1.1')).toBe(60);
  });

  it('counts each client IP and each route separately', async () => {
    for (let i = 0; i < LIMIT; i++) await call('1.1.1.1');
    await expect(call('2.2.2.2')).resolves.toBe(true);
    await expect(call('1.1.1.1', '/auth/refresh')).resolves.toBe(true);
  });

  it('audits only the first refused call of a window', async () => {
    for (let i = 0; i < LIMIT; i++) await call('1.1.1.1');
    for (let i = 0; i < 4; i++) await call('1.1.1.1').catch(() => undefined);
    expect(events).toEqual(['RATE_LIMITED']);
  });
});
