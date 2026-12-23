import {
  Controller,
  Get,
  Inject,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import type { Env } from '../../config/env.js';
import { Throttle } from '../../modules/auth/guards/api-throttle.guard.js';
import { Public } from '../../modules/auth/decorators/public.decorator.js';
import { APP_PG_POOL, PG_POOL } from '../../db/db.module.js';
import { REDIS } from '../../redis/redis.module.js';

/** How long one part may take to answer. The container's own check gives the whole call 3 s. */
const PART_TIMEOUT_MS = 2000;

/**
 * For the load balancer and the monitoring: can the API serve? Each part it needs is asked at once: both database
 * connections, Redis, the photo store (SeaweedFS) and the tile server (Martin). The answer says only ok or not: which
 * part failed goes to the log, not to whoever asks (the route is public).
 */
@Public()
@Throttle('none')
@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);
  private readonly storage: string;
  private readonly tiles: string;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(APP_PG_POOL) private readonly appPool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    config: ConfigService<Env, true>,
  ) {
    this.storage = `${config.get('SEAWEEDFS_URL', { infer: true }).replace(/\/$/, '')}/healthz`;
    this.tiles = `${config.get('MARTIN_URL', { infer: true }).replace(/\/$/, '')}/health`;
  }

  @Get()
  async check(): Promise<{ status: 'ok' }> {
    const parts: Record<string, () => Promise<unknown>> = {
      database: () => this.pool.query('SELECT 1'),
      'database (GIS)': () => this.appPool.query('SELECT 1'),
      redis: () => this.redis.ping(),
      storage: () => answers(this.storage),
      tiles: () => answers(this.tiles),
    };
    const results = await Promise.allSettled(
      Object.values(parts).map((part) => within(part(), PART_TIMEOUT_MS)),
    );
    const down = Object.keys(parts).filter(
      (_, index) => results[index]!.status === 'rejected',
    );
    if (down.length > 0) {
      this.logger.warn(`Health check failed: ${down.join(', ')} not answering`);
      throw new ServiceUnavailableException();
    }
    return { status: 'ok' };
  }
}

/** A GET that must answer 2xx. */
async function answers(url: string): Promise<void> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(PART_TIMEOUT_MS),
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
}

/** The promise, or a rejection once `ms` have passed (a database or Redis call has no timeout of its own here). */
function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
