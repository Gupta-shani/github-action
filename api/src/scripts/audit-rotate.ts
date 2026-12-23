import { createHash } from 'node:crypto';
import {
  createReadStream,
  createWriteStream,
  mkdirSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { once } from 'node:events';
import { finished } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { Client } from 'pg';
import { ownerDb, setting } from './owner-db.js';

/**
 * Rotates the audit trail: the rows of audit.events and audit.change_log older than AUDIT_KEEP_MONTHS (12) are written to
 * a gzip file of JSON lines in AUDIT_ARCHIVE_DIR, then deleted, in one transaction per table. audit.rotate deletes them
 * only if exactly the archived number of rows goes, and records the file and its SHA-256 as an AUDIT_ROTATED event.
 * Run as the owner of the database, from cron on the database host, once a day:
 *
 *   npm run db:rotate      (the database and its owner, AUDIT_ARCHIVE_DIR and AUDIT_KEEP_MONTHS from api/.env)
 *
 * Keep the archive folder on other storage than the database (and back it up): it is the only copy of the old rows.
 * The file is on disk (fsync) before the rows go. When the COMMIT fails it is not known whether the rows went, so the file
 * is kept as <name>.unconfirmed: check audit.events for its AUDIT_ROTATED event, then rename or remove it.
 * Afterwards: sessions that ended more than a year ago are removed (not those a survey still points at).
 */
const owner = ownerDb();
const dir = setting(
  'AUDIT_ARCHIVE_DIR',
  'the folder the old audit rows are archived to',
);
const months = Number(process.env.AUDIT_KEEP_MONTHS || 12);
if (!Number.isInteger(months) || months < 1) {
  throw new Error('AUDIT_KEEP_MONTHS must be a whole number >= 1');
}
const BATCH = 5000;
mkdirSync(dir, { recursive: true });

/** Forces a file (or a folder, for the name of a new file in it) onto the disk. */
async function sync(path: string): Promise<void> {
  const handle = await open(path, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

const client = new Client(owner);
await client.connect();
try {
  for (const [log, id] of [
    ['events', 'event_id'],
    ['change_log', 'id'],
  ] as const) {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    let path: string | undefined;
    try {
      await client.query(`SET LOCAL timezone = 'UTC'`);
      const {
        rows: [{ before }],
      } = await client.query<{ before: string }>(
        `SELECT (now() - make_interval(months => $1))::text AS before`,
        [months],
      );
      const file = `${log}_before_${before.slice(0, 26).replace(/[ :.]/g, '-')}.jsonl.gz`;
      path = join(dir, file);
      const gzip = createGzip();
      const written = finished(
        gzip.pipe(createWriteStream(path, { flags: 'wx' })),
      );
      let rows = 0;
      for (let last = 0; ;) {
        const batch = await client.query<{ id: string; line: string }>(
          `SELECT ${id}::text AS id, to_jsonb(t)::text AS line FROM audit.${log} t
            WHERE occurred_at < $1 AND ${id} > $2 ORDER BY ${id} LIMIT ${BATCH}`,
          [before, last],
        );
        for (const row of batch.rows) {
          if (!gzip.write(`${row.line}\n`)) await once(gzip, 'drain');
        }
        rows += batch.rowCount ?? 0;
        if ((batch.rowCount ?? 0) < BATCH) break;
        last = Number(batch.rows.at(-1)!.id);
      }
      gzip.end();
      await written;
      if (rows === 0) {
        rmSync(path);
        await client.query('ROLLBACK');
        continue;
      }
      await sync(path);
      await sync(dir);
      const sha256 = createHash('sha256');
      for await (const chunk of createReadStream(path)) sha256.update(chunk);
      const digest = sha256.digest('hex');
      await client.query('SELECT audit.rotate($1, $2, $3, $4, $5)', [
        log,
        before,
        rows,
        file,
        digest,
      ]);
      try {
        await client.query('COMMIT');
      } catch (error) {
        renameSync(path, `${path}.unconfirmed`);
        path = undefined;
        throw error;
      }
      path = undefined;
      console.log(`rotated,${log},${before},${rows},${file},${digest}`);
      // The deleted rows leave dead space; VACUUM cannot run inside a transaction.
      await client.query(`VACUUM (ANALYZE) audit.${log}`);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      // The rows stayed in the table, so a file of them would be a second, misleading copy. A file that is not ours stays.
      if (path && (error as { code?: string }).code !== 'EEXIST')
        rmSync(path, { force: true });
      throw error;
    }
  }
  // Sessions ended over a year ago (their clients and assignments go with them). A session a survey points at stays:
  // the review screen shows the survey's device from it.
  const { rowCount } = await client.query(`
    DELETE FROM auth.sessions s
     WHERE s.absolute_expires_at < now() - interval '1 year'
       AND NOT EXISTS (SELECT 1 FROM survey.submissions x WHERE x.session_id = s.session_id)
       AND NOT EXISTS (SELECT 1 FROM survey.photos x WHERE x.session_id = s.session_id)
       AND NOT EXISTS (SELECT 1 FROM survey.log x WHERE x.session_id = s.session_id)`);
  console.log(`sessions removed,${rowCount ?? 0}`);
} finally {
  await client.end();
}
