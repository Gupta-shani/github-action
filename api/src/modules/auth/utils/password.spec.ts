import { randomBytes, scryptSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hashPassword, needsRehash, verifyPassword } from './password.js';

/** A hash as the API stored it before the self-describing format: Node's scrypt defaults, "<salt hex>:<key hex>". */
const legacyHash = (password: string): string => {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${scryptSync(password, salt, 64).toString('hex')}`;
};

describe('password hashing', () => {
  it('stores scrypt N=2^17, r=8, p=1 with its parameters, and verifies it', async () => {
    const stored = await hashPassword('Ganga-River-Lotus-81');
    expect(stored).toMatch(
      /^scrypt\$131072\$8\$1\$[A-Za-z0-9+/=]{24}\$[A-Za-z0-9+/=]{88}$/,
    );
    expect(await verifyPassword('Ganga-River-Lotus-81', stored)).toBe(true);
    expect(await verifyPassword('Ganga-River-Lotus-82', stored)).toBe(false);
    expect(needsRehash(stored)).toBe(false);
  });

  it('still verifies a hash of the old format, and asks for it to be re-hashed', async () => {
    const old = legacyHash('Mango-Tree-Monsoon-47');
    expect(await verifyPassword('Mango-Tree-Monsoon-47', old)).toBe(true);
    expect(await verifyPassword('wrong', old)).toBe(false);
    expect(needsRehash(old)).toBe(true);
  });

  it('verifies a weaker self-describing hash and asks for it to be re-hashed', async () => {
    const salt = randomBytes(16);
    const key = scryptSync('pw', salt, 64, { N: 1024, r: 8, p: 1 });
    const weak = `scrypt$1024$8$1$${salt.toString('base64')}$${key.toString('base64')}`;
    expect(await verifyPassword('pw', weak)).toBe(true);
    expect(needsRehash(weak)).toBe(true);
  });

  it('refuses a damaged hash or one asking for too much memory, without throwing', async () => {
    const key = 'A'.repeat(88);
    for (const stored of [
      '',
      'garbage',
      'scrypt$x$8$1$AAAA$' + key,
      'scrypt$1000$8$1$AAAA$' + key,
      `scrypt$${2 ** 24}$8$1$AAAA$${key}`,
    ]) {
      expect(await verifyPassword('pw', stored)).toBe(false);
    }
  });
});
