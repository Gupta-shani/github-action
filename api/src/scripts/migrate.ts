import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { DB_ROLES } from '../config/env.js';
import { ownerDb, setting } from './owner-db.js';

/**
 * Brings the database up to date: runs every file of migrations that this database has not had yet, in the
 * order of their numbers (10 before 9x before 100), and remembers each in public.schema_migrations with its SHA-256.
 * Each file runs in one transaction held by this runner (the file's own BEGIN; and COMMIT; lines are left out), so the
 * file and its row in schema_migrations are kept together or not at all. A file changed after it was applied is reported.
 *
 *   npm run db:migrate
 *
 *   -- --create     on a new server: first creates the database and the service roles (their login passwords are
 *                   DB_AUTH_PASSWORD, DB_APP_PASSWORD and DB_TILES_PASSWORD of .env), then runs every migration
 *   -- --baseline   records every file as applied without running it (once, for a database built before this command);
 *                   with `--through <n>` only the files numbered up to n, the later ones are run as usual
 *
 * Everything comes from api/.env: DB_HOST, DB_PORT, DB_NAME, and the owner of the database (DB_OWNER_USER,
 * DB_OWNER_PASSWORD), because migrations create tables and grant rights.
 */
const owner = ownerDb();
const directory = join(import.meta.dirname, '../../migrations');
const flag = (name: string): boolean => process.argv.includes(name);
/** Any fixed number: two runs at the same time wait for each other instead of applying a file twice. */
const RUN_LOCK = 95_000_001;
const BEGIN = /^[ \t]*BEGIN[ \t]*;[ \t]*$/gim;
const COMMIT = /^[ \t]*COMMIT[ \t]*;[ \t]*$/gim;

/** The file without its own BEGIN; and COMMIT; lines, as the runner holds the transaction. A file is at most one transaction. */
function body(name: string, text: string): string {
  const begins = text.match(BEGIN)?.length ?? 0;
  if (begins > 1 || begins !== (text.match(COMMIT)?.length ?? 0)) {
    throw new Error(
      `${name}: a migration is one transaction, with at most one BEGIN; and one COMMIT;`,
    );
  }
  return text.replace(BEGIN, '').replace(COMMIT, '');
}

/** The roles the API and the tile server connect as. They belong to the server, so they exist before any database grants to them. */
const SERVICE_ROLES = {
  [DB_ROLES.app]: 'DB_APP_PASSWORD',
  [DB_ROLES.auth]: 'DB_AUTH_PASSWORD',
  [DB_ROLES.tiles]: 'DB_TILES_PASSWORD',
  portal_authz_admin: undefined,
  portal_auditor: undefined,
};

async function createDatabase(): Promise<void> {
  const database = owner.database!;
  const server = new Client(ownerDb('postgres'));
  await server.connect();
  try {
    const { rowCount } = await server.query(
      'SELECT 1 FROM pg_database WHERE datname = $1',
      [database],
    );
    if (rowCount) {
      throw new Error(
        `The database "${database}" exists already. Run without --create to bring it up to date`,
      );
    }
    for (const [role, passwordKey] of Object.entries(SERVICE_ROLES)) {
      const exists = await server.query(
        'SELECT 1 FROM pg_roles WHERE rolname = $1',
        [role],
      );
      if (!exists.rowCount) await server.query(`CREATE ROLE ${role} NOLOGIN`);
      if (passwordKey) {
        const password = setting(passwordKey, `the login password of ${role}`);
        if (
          passwordKey === 'DB_TILES_PASSWORD' &&
          !/^[A-Za-z0-9]+$/.test(password)
        ) {
          throw new Error(
            'DB_TILES_PASSWORD must be letters and digits only: the tile server puts it in a URL',
          );
        }
        await server.query(
          `ALTER ROLE ${role} LOGIN PASSWORD ${server.escapeLiteral(password)}`,
        );
      }
    }
    const name = server.escapeIdentifier(database);
    await server.query(`CREATE DATABASE ${name}`);
    await server.query(`REVOKE CONNECT ON DATABASE ${name} FROM PUBLIC`);
    await server.query(
      `GRANT CONNECT ON DATABASE ${name} TO ${Object.keys(SERVICE_ROLES).join(', ')}`,
    );
    console.log(`created  database ${database}`);
  } finally {
    await server.end();
  }
}

if (flag('--create')) {
  await createDatabase();
}
const baseline = flag('--baseline');
const through = flag('--through')
  ? Number(process.argv[process.argv.indexOf('--through') + 1])
  : Infinity;
if (Number.isNaN(through)) {
  throw new Error(
    '--through needs the number of the last file to record, for example --through 42',
  );
}
const client = new Client(owner);
await client.connect();
try {
  await client.query(`SELECT pg_advisory_lock(${RUN_LOCK})`);
  await client.query(`CREATE TABLE IF NOT EXISTS public.schema_migrations (
                        name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  await client.query(
    'ALTER TABLE public.schema_migrations ADD COLUMN IF NOT EXISTS checksum TEXT',
  );
  const { rows } = await client.query<{
    name: string;
    checksum: string | null;
  }>('SELECT name, checksum FROM public.schema_migrations');
  const applied = new Map(rows.map((row) => [row.name, row.checksum]));
  const number = (name: string): number => Number.parseInt(name, 10);
  const files = readdirSync(directory)
    .filter((name) => name.endsWith('.sql'))
    .sort((a, b) => number(a) - number(b) || a.localeCompare(b));

  if (
    !baseline &&
    rows.length > 0 &&
    !files.some((name) => applied.has(name))
  ) {
    throw new Error(
      'This database was built with the earlier migration files (one file per change). Their changes are the files up to 42 of today: record them once with  npm run db:migrate -- --baseline --through 42',
    );
  }
  let done = 0;
  for (const name of files) {
    const text = readFileSync(join(directory, name), 'utf8');
    const checksum = createHash('sha256').update(text).digest('hex');
    if (applied.has(name)) {
      const stored = applied.get(name);
      if (stored === null) {
        // Applied before checksums were kept: the file as it is now is taken as the one applied.
        await client.query(
          'UPDATE public.schema_migrations SET checksum = $2 WHERE name = $1',
          [name, checksum],
        );
      } else if (stored !== checksum) {
        console.warn(
          `changed  ${name} differs from the file that was applied; the database keeps what was applied`,
        );
      }
      continue;
    }
    const record = baseline && number(name) <= through;
    try {
      await client.query('BEGIN');
      // A file waits at most 10 s for a table in use, rather than queueing every request behind it.
      await client.query(`SET LOCAL lock_timeout = '10s'`);
      if (!record) await client.query(body(name, text));
      await client.query(
        'INSERT INTO public.schema_migrations (name, checksum) VALUES ($1, $2)',
        [name, checksum],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw new Error(
        `${name} failed, nothing of it was kept: ${(error as Error).message}`,
        { cause: error },
      );
    }
    done += 1;
    console.log(`${record ? 'recorded' : 'applied'}  ${name}`);
  }
  console.log(done === 0 ? 'The database is up to date.' : `${done} done.`);
} finally {
  await client.end();
}
