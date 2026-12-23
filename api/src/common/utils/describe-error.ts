/** Fields node-postgres puts on a database error. */
const PG_FIELDS = [
  'code',
  'detail',
  'hint',
  'table',
  'column',
  'constraint',
  'where',
] as const;

type Described = Error & { query?: unknown } & Partial<
    Record<(typeof PG_FIELDS)[number], unknown>
  >;

/**
 * An error as it should be read in the log. Drizzle wraps a database error as "Failed query: <sql> params: <values>"
 * and keeps the database's own reason in `cause`, so printing only the stack hides why it failed and prints the values,
 * which can be password or session hashes. Here the reason comes first, then the query without its values, the
 * Postgres fields, every cause, and the stack of the outer error.
 */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const chain: Described[] = [];
  for (
    let e: unknown = error;
    e instanceof Error && chain.length < 5;
    e = e.cause
  ) {
    chain.push(e);
  }
  const root = chain[chain.length - 1]!;
  const lines = [
    `${root.name}: ${root.message}${typeof root.code === 'string' ? ` (postgres ${root.code})` : ''}`,
  ];
  for (const e of chain) {
    if (typeof e.query === 'string') {
      lines.push(`  query: ${e.query.replace(/\s+/g, ' ')}`);
    }
    for (const field of PG_FIELDS) {
      if (e !== root || field !== 'code') {
        const value = e[field];
        if (typeof value === 'string' && value)
          lines.push(`  ${field}: ${value}`);
      }
    }
    if (e !== root && typeof e.query !== 'string') {
      lines.push(`  via ${e.name}: ${e.message}`);
    }
  }
  lines.push(
    ...(error.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line)),
  );
  return lines.join('\n');
}
