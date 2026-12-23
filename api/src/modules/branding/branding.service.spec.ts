import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { BrandingService } from './branding.service.js';

describe('BrandingService.saveNames', () => {
  let statements: { sql: string; params: unknown[] }[];
  let recorded: unknown[];
  let service: BrandingService;

  beforeEach(() => {
    statements = [];
    recorded = [];
    const dialect = new PgDialect();
    const tx = {
      execute: async (query: SQL) =>
        void statements.push(dialect.sqlToQuery(query)),
    };
    const db = { execute: async () => ({ rows: [] }) };
    const admin = {
      run: async (
        _actor: unknown,
        _client: unknown,
        _permission: string,
        work: (t: unknown) => unknown,
      ) => work(tx),
      record: async (
        _tx: unknown,
        _actor: unknown,
        _client: unknown,
        _type: string,
        detail: unknown,
      ) => void recorded.push(detail),
    };
    service = new BrandingService(
      db as never,
      admin as never,
      {} as never,
      { get: () => '/tmp' } as never,
    );
  });

  const save = (dto: object) =>
    service.saveNames({ userId: 7 } as never, {} as never, dto as never);

  it('changes only the names sent, so a partial save never clears the others', async () => {
    await save({ portalName: 'X' });
    const [update] = statements;
    expect(update!.sql).toMatch(
      /SET portal_name = \$1, updated_by = \$2, updated_at = now\(\)/,
    );
    expect(update!.sql).not.toMatch(/portal_name_hi|authority_name/);
    expect(update!.params).toEqual(['X', 7]);
    expect(recorded).toEqual([{ names: ['portalName'] }]);
  });

  it('a name sent empty (null) goes back to the default; all four can be saved at once', async () => {
    await save({
      portalName: 'X',
      portalNameHi: null,
      authorityName: 'Y',
      authorityNameHi: null,
    });
    expect(statements[0]!.sql).toMatch(
      /SET portal_name = \$1, portal_name_hi = \$2, authority_name = \$3, authority_name_hi = \$4, updated_by = \$5/,
    );
    expect(statements[0]!.params).toEqual(['X', null, 'Y', null, 7]);
  });
});
