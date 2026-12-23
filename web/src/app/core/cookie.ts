const YEAR = 60 * 60 * 24 * 365;
/** Browsers drop a cookie above 4096 bytes: leave room for the name and attributes. */
const MAX_VALUE = 3500;

/**
 * Every cookie the page writes. The names say nothing about what they hold, and the values are encoded, so a look at
 * the browser's storage tells nothing. This is not protection (the code is public): nothing secret is ever stored here,
 * and the session itself is an httpOnly cookie set by the API.
 */
export const COOKIE = {
  deviceId: 'p_v7',
  lang: 'p_c4',
  theme: 'p_r9',
  textSize: 'p_s5',
  contrast: 'p_h6',
  mapState: 'p_m3',
} as const;

/** UTF-8, then base64url: only cookie-safe characters, nothing readable at a glance. */
function encode(value: string): string {
  const binary = Array.from(new TextEncoder().encode(value), (byte) =>
    String.fromCharCode(byte),
  ).join('');
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decode(value: string): string | null {
  try {
    const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
    return new TextDecoder('utf-8', { fatal: true }).decode(
      Uint8Array.from(binary, (char) => char.charCodeAt(0)),
    );
  } catch {
    return null;
  }
}

/** The value of a cookie, or null when it is not set, cannot be read, or cookies are blocked. */
export function readCookie(name: string): string | null {
  const prefix = `${name}=`;
  const found = document.cookie.split('; ').find((part) => part.startsWith(prefix));
  return found === undefined ? null : decode(found.slice(prefix.length));
}

/** Keeps a value for a year. A value too large for one cookie is not stored. */
export function writeCookie(name: string, value: string): void {
  const encoded = encode(value);
  if (encoded.length > MAX_VALUE) return;
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${name}=${encoded}; Max-Age=${YEAR}; Path=/; SameSite=Lax${secure}`;
}

export function clearCookie(name: string): void {
  document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax`;
}
