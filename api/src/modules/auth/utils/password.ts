import {
  randomBytes,
  scrypt,
  type ScryptOptions,
  timingSafeEqual,
} from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: ScryptOptions,
) => Promise<Buffer>;

const SALT_BYTES = 16;
const KEY_BYTES = 64;

/**
 * scrypt N=2^17, r=8, p=1 (OWASP). Each hash needs 128 * N * r = 128 MiB and runs on the libuv thread pool (4 threads
 * unless UV_THREADPOOL_SIZE says otherwise), so at most 4 hashes run at once and peak memory is about 512 MiB.
 */
const COST = { N: 2 ** 17, r: 8, p: 1 };
/** The most memory a stored hash may ask for, so a damaged row cannot make one check use gigabytes. */
const MAX_MEMORY = 512 * 1024 * 1024;
const maxmem = (N: number, r: number) => 128 * N * r + 32 * 1024 * 1024;

/** Hashes before the self-describing format: "<salt hex>:<key hex>", scrypt with Node's defaults (N=16384, r=8, p=1). */
const LEGACY = { N: 16_384, r: 8, p: 1 };

/** Stored as `scrypt$<N>$<r>$<p>$<salt b64>$<key b64>`, so the cost can be raised later without breaking old hashes. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const { N, r, p } = COST;
  const key = await scryptAsync(password, salt, KEY_BYTES, {
    N,
    r,
    p,
    maxmem: maxmem(N, r),
  });
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

type Parsed = { N: number; r: number; p: number; salt: Buffer; key: Buffer };

function parse(stored: string): Parsed | null {
  const parts = stored.split('$');
  if (parts.length === 6 && parts[0] === 'scrypt') {
    const [N, r, p] = parts.slice(1, 4).map(Number) as [number, number, number];
    const ok =
      [N, r, p].every((n) => Number.isInteger(n) && n > 0) &&
      N > 1 &&
      (N & (N - 1)) === 0 &&
      128 * N * r <= MAX_MEMORY &&
      p <= 16;
    return ok
      ? {
          N,
          r,
          p,
          salt: Buffer.from(parts[4]!, 'base64'),
          key: Buffer.from(parts[5]!, 'base64'),
        }
      : null;
  }
  const [saltHex, keyHex] = stored.split(':');
  return saltHex
    ? {
        ...LEGACY,
        salt: Buffer.from(saltHex, 'hex'),
        key: Buffer.from(keyHex ?? '', 'hex'),
      }
    : null;
}

export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const parsed = parse(stored);
  if (!parsed || parsed.key.length !== KEY_BYTES || parsed.salt.length === 0) {
    return false;
  }
  const { N, r, p, salt, key } = parsed;
  const actual = await scryptAsync(password, salt, KEY_BYTES, {
    N,
    r,
    p,
    maxmem: maxmem(N, r),
  });
  return timingSafeEqual(actual, key);
}

/** Whether a stored hash is in the old format or weaker than today's cost: re-hash it at the next right password. */
export function needsRehash(stored: string): boolean {
  const parsed = parse(stored);
  return (
    !parsed ||
    !stored.startsWith('scrypt$') ||
    parsed.N < COST.N ||
    parsed.r < COST.r ||
    parsed.p < COST.p
  );
}
