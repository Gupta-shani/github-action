import type { ConfigService } from '@nestjs/config';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { SessionService } from './session.service.js';

const dialect = new PgDialect();

describe('SessionService.currentAssignment', () => {
  it('finds nothing for a user who is no longer active, so the session ends', async () => {
    const queries: string[] = [];
    const tx = {
      execute: async (query: SQL) => {
        queries.push(dialect.sqlToQuery(query).sql);
        return { rows: [] };
      },
    };
    const service = new SessionService(
      {} as never,
      {} as never,
      { get: () => 'k'.repeat(32) } as unknown as ConfigService<never, true>,
      {} as never,
      {} as never,
    );
    const current = await (
      service as unknown as {
        currentAssignment: (tx: unknown, s: object) => Promise<unknown>;
      }
    ).currentAssignment(tx, { sessionId: 's', userId: 5 });
    expect(current).toBeUndefined();
    expect(queries[0]).toContain(
      "JOIN auth.users u ON u.user_id = se.user_id AND u.status = 'ACTIVE'",
    );
  });
});

/** A drizzle query that answers `result` when awaited, whatever is chained on it; `set` values are kept. */
const query = (result: unknown, sets: object[]): unknown => {
  const self: unknown = new Proxy(() => undefined, {
    get: (_, key) =>
      key === 'then'
        ? (ok: (v: unknown) => void) => Promise.resolve(result).then(ok)
        : key === 'set'
          ? (values: object) => (sets.push(values), self)
          : () => self,
  });
  return self;
};

describe('SessionService.refreshMobile', () => {
  const client = { requestId: 'r1' } as never;
  const OLD = 'o'.repeat(43);
  const later = new Date(Date.now() + 3_600_000);
  let store: Map<string, string>;
  let sets: object[];
  let events: { type: string; detail?: object }[];
  let found: object;

  const service = () => {
    const redis = {
      get: async (key: string) => store.get(key) ?? null,
      set: async (key: string, value: string) => void store.set(key, value),
      del: async (...keys: string[]) =>
        keys.forEach((key) => store.delete(key)),
      multi: () => {
        const chain = {
          set: (key: string, value: string) => (store.set(key, value), chain),
          exec: async () => [],
        };
        return chain;
      },
    };
    const tx = {
      select: () => query([found], sets),
      update: () => query([{ idleAt: later }], sets),
      execute: async () => ({
        rows: [{ fullName: 'Sanjay', placeId: null, assignmentId: 1 }],
      }),
    };
    const audit = {
      transaction: (_c: unknown, _u: unknown, work: (t: unknown) => unknown) =>
        work(tx),
      record: async (
        _c: unknown,
        type: string,
        _o: unknown,
        options?: { detail?: object },
      ) => void events.push({ type, detail: options?.detail }),
    };
    return new SessionService(
      {} as never,
      redis as never,
      {
        get: (key: string) =>
          key === 'JWT_ACCESS_SECRET' ? 'k'.repeat(32) : 900,
      } as never,
      audit as never,
      {} as never,
    );
  };
  const row = (current: boolean) => ({
    sessionId: 'mob',
    userId: 9,
    deviceId: 'dev-1',
    current,
    live: true,
    absoluteAt: later,
  });
  const revoked = () => sets.some((values) => 'revokedReason' in values);

  beforeEach(() => {
    store = new Map();
    sets = [];
    events = [];
  });

  it('answers a retry of the replaced token from the same device with the same pair, and keeps the session', async () => {
    const sessions = service();
    found = row(true);
    const first = await sessions.refreshMobile(OLD, 'dev-1', client);
    found = row(false);
    const again = await sessions.refreshMobile(OLD, 'dev-1', client);
    expect(again.accessToken).toBe(first.accessToken);
    expect(again.refreshToken).toBe(first.refreshToken);
    expect(revoked()).toBe(false);
    expect(events.map((e) => e.type)).toEqual([
      'MOBILE_TOKEN_REFRESHED',
      'MOBILE_TOKEN_REFRESHED',
    ]);
    expect(events[1]!.detail).toEqual({ retry: true });
    // Redis holds neither token in the clear.
    const kept = [...store.values()].join(' ');
    expect(kept).not.toContain(first.refreshToken);
    expect(kept).not.toContain(first.accessToken);
  });

  it('ends the session when the replaced token comes from another device', async () => {
    const sessions = service();
    found = row(true);
    await sessions.refreshMobile(OLD, 'dev-1', client);
    found = row(false);
    await expect(
      sessions.refreshMobile(OLD, 'dev-2', client),
    ).rejects.toThrow();
    expect(sets).toContainEqual(
      expect.objectContaining({ revokedReason: 'REFRESH_TOKEN_REUSED' }),
    );
  });

  it('ends the session when the replaced token comes after the retry window', async () => {
    const sessions = service();
    found = row(true);
    await sessions.refreshMobile(OLD, 'dev-1', client);
    store.clear(); // the 10-second entry ran out
    found = row(false);
    await expect(
      sessions.refreshMobile(OLD, 'dev-1', client),
    ).rejects.toThrow();
    expect(sets).toContainEqual(
      expect.objectContaining({ revokedReason: 'REFRESH_TOKEN_REUSED' }),
    );
  });
});

describe('SessionService.endReplaced', () => {
  it('ends the live web session of the replaced cookie, and ignores an unknown one', async () => {
    let rows: object[] = [{ userId: 7, sessionId: 'old' }];
    const ended: string[] = [];
    const service = new SessionService(
      { select: () => query(rows, []) } as never,
      {} as never,
      { get: () => 'k'.repeat(32) } as never,
      {} as never,
      {} as never,
    );
    (
      service as unknown as {
        end: (s: { sessionId: string }, reason: string) => Promise<void>;
      }
    ).end = async (session, reason) =>
      void ended.push(`${session.sessionId}:${reason}`);
    await service.endReplaced('token', {} as never);
    rows = [];
    await service.endReplaced('unknown', {} as never);
    expect(ended).toEqual(['old:REPLACED']);
  });
});
