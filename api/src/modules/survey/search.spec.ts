import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Tx } from '../auth/services/auth-audit.service.js';
import { foundIds } from './search.js';

const txOf = (count: number) =>
  ({
    execute: async () => ({
      rows: Array.from({ length: count }, (_, id) => ({ id })),
    }),
  }) as unknown as Tx;

describe('foundIds threshold', () => {
  it('returns the ids when fewer than `most` rows match', async () => {
    expect(await foundIds(txOf(2), [sql`SELECT 1`], 3)).toEqual([0, 1]);
  });
  it('returns null (walk path) when exactly `most` rows match', async () => {
    expect(await foundIds(txOf(3), [sql`SELECT 1`], 3)).toBeNull();
  });
});
