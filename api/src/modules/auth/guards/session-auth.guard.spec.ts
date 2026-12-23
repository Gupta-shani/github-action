import { type ExecutionContext, UnauthorizedException } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { SessionAuthGuard } from './session-auth.guard.js';
import { SESSION_COOKIE } from '../utils/session-cookie.js';
import type { SessionService } from '../services/session.service.js';

const ACCESS = 'A'.repeat(43);

/** Redis for the failed-token counter: a set per key stands in for the HyperLogLog. */
const failed = new Map<string, Set<string>>();
const redis = {
  multi() {
    let key = '';
    const chain = {
      pfadd: (k: string, value: string) => (
        (key = k),
        failed.set(k, (failed.get(k) ?? new Set()).add(value)),
        chain
      ),
      expire: () => chain,
      pfcount: () => chain,
      ttl: () => chain,
      exec: async () => [
        [null, 1],
        [null, 1],
        [null, failed.get(key)!.size],
        [null, 42],
      ],
    };
    return chain;
  },
};

function run(options: {
  isPublic?: boolean;
  cookie?: string;
  method?: string;
  csrf?: string;
  live?: boolean;
  tab?: string;
  authorization?: string;
  route?: string;
  ip?: string;
}) {
  const request: {
    method: string;
    url: string;
    ip: string;
    routeOptions: { url: string };
    cookies: Record<string, string>;
    headers: Record<string, string | undefined>;
    user?: unknown;
  } = {
    method: options.method ?? 'GET',
    url: options.route ?? '/api/v1/gis/layers',
    ip: options.ip ?? '10.0.0.1',
    routeOptions: { url: options.route ?? '/api/v1/gis/layers' },
    cookies: options.cookie ? { [SESSION_COOKIE]: options.cookie } : {},
    headers: {
      'x-csrf-token': options.csrf,
      ...(options.tab ? { 'x-tab-id': options.tab } : {}),
      ...(options.authorization
        ? { authorization: options.authorization }
        : {}),
    },
  };
  const response = {
    headers: {} as Record<string, unknown>,
    header(name: string, value: unknown) {
      this.headers[name] = value;
    },
  };
  const context = {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ExecutionContext;
  const reflector = {
    getAllAndOverride: () => options.isPublic ?? false,
  } as unknown as Reflector;
  const sessions = {
    // A live session belongs to user 7; its CSRF token is "good".
    authenticate: async () =>
      (options.live ?? true) ? { userId: 7, sessionId: 'abc' } : null,
    csrfValid: (_: string, supplied: unknown) => supplied === 'good',
    // The mobile app's live access token is ACCESS; its session belongs to user 9.
    authenticateAccess: async (token: string) =>
      token === ACCESS ? { userId: 9, sessionId: 'mob' } : null,
  } as unknown as SessionService;
  return {
    request,
    response,
    result: new SessionAuthGuard(
      reflector,
      sessions,
      redis as never,
    ).canActivate(context),
  };
}

describe('SessionAuthGuard', () => {
  it('lets public routes through without a session', async () => {
    await expect(run({ isPublic: true }).result).resolves.toBe(true);
  });

  it('rejects a request without the session cookie', async () => {
    await expect(run({}).result).rejects.toThrow();
  });

  it('rejects a cookie whose session was revoked, expired or never existed', async () => {
    await expect(
      run({ cookie: 'token', live: false }).result,
    ).rejects.toThrow();
  });

  it('accepts the cookie of a live session and exposes user and session', async () => {
    const { request, result } = run({ cookie: 'token' });
    await expect(result).resolves.toBe(true);
    expect(request.user).toEqual({ userId: 7, sessionId: 'abc' });
  });

  it("rejects a tab that did not sign in, although another tab's cookie is there", async () => {
    await expect(
      run({ cookie: 'token', tab: 'AbCdEfGhIjKlMnOpQrSt_-' }).result,
    ).rejects.toThrow();
  });

  it('needs the CSRF token on every request that changes something', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      await expect(run({ cookie: 'token', method }).result).rejects.toThrow(
        /CSRF/,
      );
      await expect(
        run({ cookie: 'token', method, csrf: 'bad' }).result,
      ).rejects.toThrow(/CSRF/);
      await expect(
        run({ cookie: 'token', method, csrf: 'good' }).result,
      ).resolves.toBe(true);
    }
  });

  it('asks for no CSRF token on reads', async () => {
    for (const method of ['GET', 'HEAD', 'OPTIONS']) {
      await expect(run({ cookie: 'token', method }).result).resolves.toBe(true);
    }
  });

  it('accepts the access token of the mobile app, with no CSRF token, also on writes', async () => {
    for (const method of ['GET', 'POST', 'DELETE']) {
      const { request, result } = run({
        authorization: `Bearer ${ACCESS}`,
        method,
      });
      await expect(result).resolves.toBe(true);
      expect(request.user).toEqual({ userId: 9, sessionId: 'mob' });
    }
  });

  it('rejects an unknown, malformed or non-bearer Authorization header, even with a live cookie', async () => {
    for (const authorization of [
      `Bearer ${'B'.repeat(43)}`,
      'Bearer short',
      `Basic ${ACCESS}`,
      ACCESS,
    ]) {
      await expect(
        run({ authorization, cookie: 'token', csrf: 'good' }).result,
      ).rejects.toThrow();
    }
  });

  it('refuses the mobile access token on every administration route, but not elsewhere', async () => {
    for (const route of [
      '/api/v1/users',
      '/api/v1/users/:id',
      '/api/v1/roles',
      '/api/v1/role-assignments/:id',
      '/api/v1/access/catalog',
      '/api/v1/policies',
      '/api/v1/data-assignments',
      '/api/v1/hierarchy/nodes',
      '/api/v1/master-data/:type',
      '/api/v1/access-review',
    ]) {
      await expect(
        run({ authorization: `Bearer ${ACCESS}`, route }).result,
      ).rejects.toThrow(/web portal only/);
    }
    for (const route of [
      '/api/v1/mobile/map/style',
      '/api/v1/survey/form',
      '/api/v1/session',
      '/api/v1/accessories',
    ]) {
      await expect(
        run({ authorization: `Bearer ${ACCESS}`, route }).result,
      ).resolves.toBe(true);
    }
    // The web session may use them.
    await expect(
      run({ cookie: 'token', route: '/api/v1/users' }).result,
    ).resolves.toBe(true);
  });

  it('answers 429 once one address has sent more than 60 different refused tokens in a minute', async () => {
    failed.clear();
    for (let i = 0; i < 60; i++) {
      await expect(
        run({
          authorization: `Bearer ${String(i).padStart(43, 'x')}`,
          ip: '10.9.9.9',
        }).result,
      ).rejects.toThrow(UnauthorizedException);
    }
    const { result, response } = run({
      cookie: 'another',
      live: false,
      ip: '10.9.9.9',
    });
    await expect(result).rejects.toThrow(/Too many requests/);
    expect(response.headers['Retry-After']).toBe(42);
    // Another address is not affected.
    await expect(
      run({ cookie: 'another', live: false, ip: '10.9.9.8' }).result,
    ).rejects.toThrow(UnauthorizedException);
  });

  it('keeps answering 401 to a tab that repeats one dead cookie', async () => {
    failed.clear();
    for (let i = 0; i < 100; i++) {
      await expect(
        run({ cookie: 'dead', live: false, ip: '10.7.7.7' }).result,
      ).rejects.toThrow(UnauthorizedException);
    }
  });

  it('does not count a request that sent no token at all', async () => {
    failed.clear();
    await expect(run({ ip: '10.6.6.6' }).result).rejects.toThrow(
      UnauthorizedException,
    );
    expect(failed.size).toBe(0);
  });
});
