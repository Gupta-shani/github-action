import 'reflect-metadata';
import { ServiceUnavailableException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HealthController } from './health.controller.js';

const config = {
  get: (name: string) =>
    ({ SEAWEEDFS_URL: 'http://store:8888/', MARTIN_URL: 'http://tiles:3010' })[
      name
    ],
};

function setup(
  overrides: {
    db?: () => Promise<unknown>;
    redis?: () => Promise<unknown>;
    fetch?: (url: string) => Promise<Response>;
  } = {},
) {
  const pool = { query: vi.fn(overrides.db ?? (async () => ({ rows: [] }))) };
  const appPool = { query: vi.fn(async () => ({ rows: [] })) };
  const redis = { ping: vi.fn(overrides.redis ?? (async () => 'PONG')) };
  const fetch = vi.fn(overrides.fetch ?? (async () => new Response('ok')));
  vi.stubGlobal('fetch', fetch);
  const controller = new HealthController(
    pool as never,
    appPool as never,
    redis as never,
    config as never,
  );
  const warn = vi
    .spyOn(
      (controller as unknown as { logger: { warn: (m: string) => void } })
        .logger,
      'warn',
    )
    .mockImplementation(() => undefined);
  return { controller, fetch, warn, pool, appPool, redis };
}

describe('HealthController', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('is ok only after both databases, Redis, the photo store and the tile server answered', async () => {
    const { controller, fetch, pool, appPool, redis } = setup();
    await expect(controller.check()).resolves.toEqual({ status: 'ok' });
    expect(pool.query).toHaveBeenCalledWith('SELECT 1');
    expect(appPool.query).toHaveBeenCalledWith('SELECT 1');
    expect(redis.ping).toHaveBeenCalled();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      'http://store:8888/healthz',
      'http://tiles:3010/health',
    ]);
  });

  it('answers 503 without saying which part failed, and names it in the log', async () => {
    const { controller, warn } = setup({
      fetch: async (url) =>
        url.includes('store')
          ? new Response('', { status: 502 })
          : new Response('ok'),
    });
    const refused = controller.check();
    await expect(refused).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(refused).rejects.toThrow('Service Unavailable');
    expect(warn).toHaveBeenCalledWith(
      'Health check failed: storage not answering',
    );
  });

  it('names every part that is down: a refused database and a tile server that cannot be reached', async () => {
    const { controller, warn } = setup({
      db: async () => Promise.reject(new Error('ECONNREFUSED')),
      fetch: async (url) =>
        url.includes('tiles')
          ? Promise.reject(new TypeError('fetch failed'))
          : new Response('ok'),
    });
    await expect(controller.check()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(warn).toHaveBeenCalledWith(
      'Health check failed: database, tiles not answering',
    );
  });

  it('gives up on a part that hangs after 2 seconds, so the container check (3 s) gets an answer', async () => {
    vi.useFakeTimers();
    const { controller, warn } = setup({
      redis: () => new Promise(() => undefined),
    });
    const answer = controller.check().catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await answer).toBeInstanceOf(ServiceUnavailableException);
    expect(warn).toHaveBeenCalledWith(
      'Health check failed: redis not answering',
    );
  });
});
