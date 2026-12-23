import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { FastifyReply } from 'fastify';
import type { Redis } from 'ioredis';
import type { Env } from '../../../config/env.js';
import { REDIS } from '../../../redis/redis.module.js';
import type { AuthenticatedRequest } from './session-auth.guard.js';

const WINDOW_SECONDS = 60;
const THROTTLE_KEY = 'throttle';

/** A route with its own allowance: 'tiles' for map tiles (a map asks for dozens at once), 'none' for no limit here. */
export const Throttle = (bucket: 'tiles' | 'none') =>
  SetMetadata(THROTTLE_KEY, bucket);

/**
 * A ceiling on how fast one caller may use the API as a whole: per signed-in user, or per address before sign-in.
 * (The sign-in routes have their own, much lower, limit in RateLimitGuard.) It protects the database and the tile
 * server from a runaway script or a stolen token being used to scrape.
 */
@Injectable()
export class ApiThrottleGuard implements CanActivate {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly config: ConfigService<Env, true>,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const bucket =
      this.reflector.getAllAndOverride<'tiles' | 'none' | undefined>(
        THROTTLE_KEY,
        [context.getHandler(), context.getClass()],
      ) ?? 'api';
    if (bucket === 'none') {
      return true;
    }
    const http = context.switchToHttp();
    const request = http.getRequest<AuthenticatedRequest>();
    const limit = this.config.get(
      bucket === 'tiles'
        ? 'TILE_RATE_LIMIT_PER_MINUTE'
        : 'API_RATE_LIMIT_PER_MINUTE',
      { infer: true },
    );
    const who = request.user ? `u${request.user.userId}` : `ip${request.ip}`;
    const key = `throttle:${bucket}:${who}`;

    // One round trip. The counter is created together with its expiry, so it can never outlive its window.
    const replies = await this.redis
      .multi()
      .set(key, 0, 'EX', WINDOW_SECONDS, 'NX')
      .incr(key)
      .exec();
    const count = Number(replies?.[1]?.[1] ?? 0);
    if (count <= limit) {
      return true;
    }
    http
      .getResponse<FastifyReply>()
      .header('Retry-After', Math.max(1, await this.redis.ttl(key)));
    throw new HttpException(
      'Too many requests. Wait a moment and try again.',
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
