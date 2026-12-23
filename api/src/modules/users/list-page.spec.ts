import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { COUNT_CAP, ListQuery, matches, paged } from './list-page.js';

const text = (query: unknown): string =>
  JSON.stringify((query as { queryChunks: unknown[] }).queryChunks);
const query = (raw: object) => plainToInstance(ListQuery, raw);

describe('ListQuery', () => {
  it('takes 25 rows from the first by default, and trims the words', () => {
    const q = query({ q: '  ravi ' });
    expect(validateSync(q)).toEqual([]);
    expect(q).toMatchObject({ q: 'ravi', limit: 25, offset: 0 });
  });

  it('refuses more than 100 rows, a negative start and a start past the count', () => {
    expect(validateSync(query({ limit: '101' }))).toHaveLength(1);
    expect(validateSync(query({ offset: '-1' }))).toHaveLength(1);
    expect(validateSync(query({ offset: String(COUNT_CAP + 1) }))).toHaveLength(
      1,
    );
    expect(validateSync(query({ limit: '100', offset: '50' }))).toEqual([]);
  });
});

describe('matches', () => {
  it('is always true without words, and looks in every text in any case otherwise', () => {
    expect(text(matches('', sql`u.full_name`))).toContain('TRUE');
    const found = text(matches('Ravi', sql`u.full_name`, sql`u.username`));
    expect(found).toContain('strpos(lower(concat_ws');
    expect(found).toContain('u.username');
  });
});

describe('paged', () => {
  it('reads one page in the given order and counts the whole list to one past the cap', async () => {
    const answers = [[{ id: 1 }], [{ n: 31 }]];
    const execute = vi.fn(async (_query: unknown) => ({
      rows: answers.shift() ?? [],
    }));
    const page = await paged(
      { execute } as never,
      sql`SELECT u.id`,
      sql`FROM auth.users u WHERE TRUE`,
      sql`u.id DESC`,
      {
        q: '',
        limit: 10,
        offset: 20,
      },
    );
    expect(page).toEqual({ rows: [{ id: 1 }], total: 31 });
    const [rows, count] = execute.mock.calls.map((call) => text(call[0]));
    expect(rows).toContain('ORDER BY');
    expect(rows).toContain('LIMIT ');
    expect(rows).toMatch(/10.*OFFSET .*20/);
    expect(count).toContain('count(*)');
    // one more than the cap: a longer list says "more than"
    expect(count).toContain(String(COUNT_CAP + 1));
  });
});
