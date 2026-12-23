import { describe, expect, it } from 'vitest';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from './limits.js';
import { passwordViolation } from './password-policy.js';

describe('passwordViolation', () => {
  const check = (next: string) =>
    passwordViolation('ravi.kumar', 'Old-Password#12', next);

  it('accepts a new password of every allowed length with all four character classes', () => {
    const longest = 'Correct-Horse12' + 'x'.repeat(PASSWORD_MAX_LENGTH - 15);
    expect(check(longest)).toBeNull();
    expect(longest.length).toBe(PASSWORD_MAX_LENGTH);
    expect(check('Aa1!aaaaaaaa')).toBeNull();
    expect('Aa1!aaaaaaaa'.length).toBe(PASSWORD_MIN_LENGTH);
  });

  it('rejects fewer than the minimum length', () => {
    expect(check('Aa1!aaaaaaa')).toMatch(/at least 12/);
  });

  it('rejects the current password', () => {
    expect(
      passwordViolation('ravi.kumar', 'Same-Password#26', 'Same-Password#26'),
    ).toMatch(/differ/);
  });

  it('checks everything but reuse when the current password is not known (forgotten-password reset)', () => {
    expect(passwordViolation('ravi.kumar', null, 'Aa1!aaaaaaaa')).toBeNull();
    expect(passwordViolation('ravi.kumar', null, 'Aa1!ravi.kumar')).toMatch(
      /username/,
    );
  });

  it.each([
    'My-Password#2026',
    'Admin@Office-12',
    'Qwerty#Lucknow9',
    'Abc-123456-Xyz!',
  ])('rejects a password with a common word or run: %s', (password) => {
    expect(check(password)).toMatch(/common words/);
  });

  it('rejects a password containing the username in any letter case', () => {
    expect(check('X-RAVI.kumar-1a')).toMatch(/username/);
  });

  it.each([
    ['no uppercase letter', 'pqrstuvw-1jklmn'],
    ['no lowercase letter', 'PQRSTUVW-1JKLMN'],
    ['no digit', 'Pqrstuvw-ijklmn'],
    ['no special character', 'Pqrstuvw1jklmnp'],
  ])('rejects a password with %s', (_missing, password) => {
    expect(check(password)).toMatch(
      /uppercase letter, a lowercase letter, a digit and a special character/,
    );
  });
});
