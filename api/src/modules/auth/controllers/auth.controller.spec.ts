import type { FastifyReply, FastifyRequest } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import type { ClientInfo } from '../decorators/client-info.js';
import { SESSION_COOKIE } from '../utils/session-cookie.js';
import { AuthController } from './auth.controller.js';

const client = { requestId: 'r1' } as ClientInfo;

function setUp(result: object, cookies: Record<string, string>) {
  const auth = { login: vi.fn(async () => result) };
  const sessions = {
    endReplaced: vi.fn(async () => undefined),
    ended: vi.fn(async () => new Set<string>()),
  };
  const res = { setCookie: vi.fn(), clearCookie: vi.fn() };
  const req = { headers: {}, cookies } as unknown as FastifyRequest;
  const controller = new AuthController(auth as never, sessions as never);
  const login = () =>
    controller.login({} as never, client, req, res as unknown as FastifyReply);
  return { sessions, res, login };
}

describe('AuthController sign-in', () => {
  it("ends the session the tab's cookie held before, and sets the new one", async () => {
    const { sessions, res, login } = setUp(
      { status: 'OK', sessionToken: 'new' },
      { [SESSION_COOKIE]: 'old' },
    );
    await expect(login()).resolves.toEqual({ status: 'OK' });
    expect(res.setCookie).toHaveBeenCalledWith(
      SESSION_COOKIE,
      'new',
      expect.anything(),
    );
    expect(sessions.endReplaced).toHaveBeenCalledWith('old', client);
  });

  it('ends nothing when the tab had no session, or the sign-in is not finished', async () => {
    const first = setUp({ status: 'OK', sessionToken: 'new' }, {});
    await first.login();
    expect(first.sessions.endReplaced).not.toHaveBeenCalled();
    const choosing = setUp(
      { status: 'SELECT', selectionToken: 's', assignments: [] },
      { [SESSION_COOKIE]: 'old' },
    );
    await choosing.login();
    expect(choosing.sessions.endReplaced).not.toHaveBeenCalled();
  });
});
