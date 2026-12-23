import type { FastifyRequest } from 'fastify';
import { describe, expect, it } from 'vitest';
import {
  otherSessionCookies,
  sessionCookieName,
  sessionToken,
} from './session-cookie.js';

const TAB = 'AbCdEfGhIjKlMnOpQrSt_-';
const request = (
  cookies: Record<string, string | undefined>,
  tab?: string | string[],
) =>
  ({
    cookies,
    headers: tab === undefined ? {} : { 'x-tab-id': tab },
  }) as unknown as FastifyRequest;

describe('session cookie of a tab', () => {
  it('names the cookie after the tab, and uses the plain name for a client without tabs', () => {
    expect(sessionCookieName(request({}, TAB))).toBe(`p_x1_${TAB}`);
    expect(sessionCookieName(request({}))).toBe('p_x1');
  });

  it('refuses a malformed tab id', () => {
    for (const tab of [
      'short',
      `${TAB}x`,
      'AbCdEfGhIjKlMnOpQrSt;=',
      [TAB, TAB],
    ]) {
      expect(sessionCookieName(request({}, tab))).toBeNull();
    }
  });

  it("reads only this tab's session, so another tab is not signed in", () => {
    const cookies = { [`p_x1_${TAB}`]: 'mine', p_x1: 'plain' };
    expect(sessionToken(request(cookies, TAB))).toBe('mine');
    expect(sessionToken(request(cookies, 'ZZZZZZZZZZZZZZZZZZZZZZ'))).toBeNull();
    expect(sessionToken(request(cookies))).toBe('plain');
    expect(sessionToken(request(cookies, 'bad'))).toBeNull();
    expect(sessionToken(request({ [`p_x1_${TAB}`]: '' }, TAB))).toBeNull();
  });

  it('lists the session cookies of the other tabs only', () => {
    const cookies = {
      [`p_x1_${TAB}`]: 'mine',
      p_x1_other: 'theirs',
      p_x1: 'plain',
      p_k2: 'not a session',
    };
    expect(otherSessionCookies(request(cookies), `p_x1_${TAB}`)).toEqual([
      ['p_x1_other', 'theirs'],
      ['p_x1', 'plain'],
    ]);
  });
});
