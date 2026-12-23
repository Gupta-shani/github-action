import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { coversNode, coversUser } from './admin-area.js';

const text = (query: ReturnType<typeof sql>) =>
  new PgDialect().sqlToQuery(query).sql;

describe('admin area on each row of a list', () => {
  it('asks once whether the person covers everyone, and checks the row only otherwise', () => {
    expect(text(coversUser(sql`u.user_id`))).toBe(
      '((SELECT master.admin_is_global()) OR master.admin_covers_user(u.user_id))',
    );
    expect(text(coversNode(sql`da.node_cd`))).toBe(
      '((SELECT master.admin_is_global()) OR master.admin_covers_node(da.node_cd))',
    );
  });
});
