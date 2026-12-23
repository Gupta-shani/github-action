import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';
import type { Env } from '../../../config/env.js';
import { REDIS } from '../../../redis/redis.module.js';
import { AuthAudit } from '../services/auth-audit.service.js';
import { clientInfo } from '../decorators/client-info.js';

const WINDOW_SECONDS = 60;

/** At most AUTH_RATE_LIMIT_PER_MINUTE calls per client IP and route per minute. The first refused call of a window is audited. */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    private readonly config: ConfigService<Env, true>,
    private readonly audit: AuthAudit,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const route = `${request.method} ${request.routeOptions.url}`;
    const limit = this.config.get('AUTH_RATE_LIMIT_PER_MINUTE', {
      infer: true,
    });

    // One transaction: the counter is created together with its expiry, so a counter can never outlive its window.
    const key = `rate:${route}:${request.ip}`;
    const replies = await this.redis
      .multi()
      .set(key, 0, 'EX', WINDOW_SECONDS, 'NX')
      .incr(key)
      .exec();
    const count = Number(replies?.[1]?.[1] ?? 0);
    if (count <= limit) {
      return true;
    }

    if (count === limit + 1) {
      await this.audit.record(clientInfo(request), 'RATE_LIMITED', 'DENIED', {
        detail: { route, limit, windowSeconds: WINDOW_SECONDS },
      });
    }
    http
      .getResponse<FastifyReply>()
      .header('Retry-After', await this.redis.ttl(key));
    throw new HttpException(
      'Too many attempts. Wait a minute and try again.',
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
