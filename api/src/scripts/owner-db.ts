import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ClientConfig } from 'pg';

/**
 * The db:* scripts read their settings from api/.env, as the API does. A variable already set (on the command line)
 * wins over the file.
 */
const envFile = join(import.meta.dirname, '../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

/** A setting of the scripts: the value from the environment, or a stop that names what is missing. */
export function setting(key: string, meaning: string): string {
  const value = process.env[key];
  if (!value) throw new Error(`${key} (${meaning}) is required in api/.env`);
  return value;
}

function port(): number {
  const value = Number(setting('DB_PORT', 'the database port'));
  if (!Number.isInteger(value) || value < 1 || value > 65_535)
    throw new Error('DB_PORT must be a port number (1-65535)');
  return value;
}

/**
 * The database as its owner (migrations create tables and grant rights). DB_OWNER_PASSWORD may be left empty: pg then
 * takes it from ~/.pgpass, which keeps the owner's password out of .env on a server. The API never reads these two.
 */
export function ownerDb(
  database = setting('DB_NAME', 'the database name'),
): ClientConfig {
  return {
    host: setting('DB_HOST', 'the database server'),
    port: port(),
    database,
    user: setting('DB_OWNER_USER', 'the owner of the database'),
    password: process.env.DB_OWNER_PASSWORD || undefined,
    ssl: process.env.DB_SSL?.toLowerCase() === 'true' || undefined,
  };
}
