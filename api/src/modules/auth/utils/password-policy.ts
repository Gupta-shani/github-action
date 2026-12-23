import { PASSWORD_MIN_LENGTH } from './limits.js';

/** Words and runs that the first guesses of any attacker contain. The web checklist (change-password.ts) has the same list. */
const WEAK_PARTS = [
  'password',
  'passw0rd',
  'admin',
  'welcome',
  'qwerty',
  'asdf',
  'abcdef',
  '123456',
  '654321',
];

/**
 * What is wrong with the new password, or null when it is acceptable. The upper length limit is checked on the request,
 * and reuse of old passwords against the stored hashes. With a short maximum length, mixed character classes are what
 * keeps the password hard to guess. A forgotten-password reset has no current password (null): the caller compares the
 * new password with the stored hash instead.
 */
export function passwordViolation(
  username: string,
  currentPassword: string | null,
  newPassword: string,
): string | null {
  if (newPassword.length < PASSWORD_MIN_LENGTH) {
    return `The new password must be at least ${PASSWORD_MIN_LENGTH} characters`;
  }
  if (newPassword === currentPassword) {
    return 'The new password must differ from the current one';
  }
  if (newPassword.toLowerCase().includes(username.toLowerCase())) {
    return 'The new password must not contain the username';
  }
  if (WEAK_PARTS.some((part) => newPassword.toLowerCase().includes(part))) {
    return 'The new password must not contain common words or runs such as password, admin, qwerty or 123456';
  }
  if (
    !/[a-z]/.test(newPassword) ||
    !/[A-Z]/.test(newPassword) ||
    !/\d/.test(newPassword) ||
    !/[^A-Za-z0-9]/.test(newPassword)
  ) {
    return 'The new password must include an uppercase letter, a lowercase letter, a digit and a special character';
  }
  return null;
}
