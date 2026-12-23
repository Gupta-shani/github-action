import type { FastifyRequest } from 'fastify';

/** The cookie that carries the session: httpOnly, so the page's JavaScript can never read it. The name gives nothing away (OWASP: session ID name fingerprinting). */
export const SESSION_COOKIE = 'p_x1';
/** Every route of the API lives under this path, so the cookie goes nowhere else. */
export const SESSION_COOKIE_PATH = '/api/v1';
/**
 * Never readable by the page, never sent to another site, never sent over plain http (browsers accept it on localhost).
 * No Max-Age: the cookie belongs to one tab and goes when the browser closes; the server ends the session on its own clock.
 */
export const COOKIE_FLAGS = {
  httpOnly: true,
  sameSite: 'strict',
  secure: true,
  path: SESSION_COOKIE_PATH,
} as const;
/** The header a page repeats the CSRF token in, on every request that changes something. */
export const CSRF_HEADER = 'x-csrf-token';
/** Every browser tab sends its own random id here, so each tab signs in on its own. */
export const TAB_HEADER = 'x-tab-id';

/** 16 random bytes in base64url, as the web page makes them. */
const TAB_ID = /^[A-Za-z0-9_-]{22}$/;

/**
 * The name of the session cookie for this request: a tab's session lives in a cookie named after the tab, so a second
 * tab, with another id, finds no session. A client without tabs (a script, curl) sends no id and uses the plain name.
 * Null when the id is malformed.
 */
export function sessionCookieName(request: FastifyRequest): string | null {
  const tab = request.headers[TAB_HEADER];
  if (tab === undefined) return SESSION_COOKIE;
  return typeof tab === 'string' && TAB_ID.test(tab)
    ? `${SESSION_COOKIE}_${tab}`
    : null;
}

/** The session token this request carries, or null. */
export function sessionToken(request: FastifyRequest): string | null {
  const name = sessionCookieName(request);
  const token: unknown = name ? request.cookies?.[name] : undefined;
  return typeof token === 'string' && token.length > 0 ? token : null;
}

/** Session cookies of other tabs (and the plain one) the browser still sends, by name. */
export function otherSessionCookies(
  request: FastifyRequest,
  own: string,
): [name: string, token: string][] {
  return Object.entries(request.cookies ?? {}).filter(
    (entry): entry is [string, string] =>
      entry[0] !== own &&
      (entry[0] === SESSION_COOKIE ||
        entry[0].startsWith(`${SESSION_COOKIE}_`)) &&
      typeof entry[1] === 'string' &&
      entry[1].length > 0,
  );
}
