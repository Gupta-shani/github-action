import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { hashPassword } from '../modules/auth/utils/password.js';
import { ownerDb, setting } from './owner-db.js';

/**
 * Development only: puts the example data (example_data.sql beside this file) into a database that has had `npm run db:migrate`,
 * and gives the example users the same known password. It runs again safely: the data goes in once, the password is set
 * every time. It refuses a database that has any other user, so it can never give a real person a known password.
 *
 *   npm run db:seed      (the database and its owner from api/.env, the example users' password from SEED_PASSWORD)
 */
if (process.env.NODE_ENV === 'production') {
  throw new Error('Refusing to seed example users in production');
}
const owner = ownerDb();
const password = setting('SEED_PASSWORD', 'the password of the example users');

/** The users of example_data.sql that sign in (bootstrap has no password). */
const EXAMPLE_USERS = [
  'sec.admin',
  'ravi.kumar',
  'meena.devi',
  'sanjay.verma',
  'policy.author',
  'policy.approver',
  'asha.auditor',
  'old.user',
];

const client = new Client(owner);
await client.connect();
try {
  const { rows: others } = await client.query<{ username: string }>(
    `SELECT username FROM auth.users WHERE username <> ALL($1) ORDER BY username LIMIT 5`,
    [['bootstrap', ...EXAMPLE_USERS]],
  );
  if (others.length > 0) {
    throw new Error(
      `Refusing to seed: this database has users that are not example users (${others.map((u) => u.username).join(', ')})`,
    );
  }
  const seeded = (
    await client.query(`SELECT 1 FROM auth.users WHERE username = 'sec.admin'`)
  ).rowCount;
  if (!seeded) {
    await client.query(
      readFileSync(
        join(import.meta.dirname, './example_data.sql'),
        'utf8',
      ),
    );
    console.log('Example data added');
  }
  // Sanjay Verma must change his password at the next sign-in, as the example data says.
  const { rowCount } = await client.query(
    `UPDATE auth.credentials c SET password_hash = $1, password_set_at = now(), must_reset = u.username = 'sanjay.verma',
            failed_attempts = 0, locked_until = NULL
       FROM auth.users u
      WHERE u.user_id = c.user_id AND u.username = ANY($2)`,
    [await hashPassword(password), EXAMPLE_USERS],
  );
  console.log(`Password set for ${rowCount} users`);
} finally {
  await client.end();
}
