import { createHash } from 'node:crypto';
import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';
import { REDIS } from '../../../redis/redis.module.js';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { SessionService } from '../services/session.service.js';
import {
  CSRF_HEADER,
  sessionToken,
  TAB_HEADER,
} from '../utils/session-cookie.js';

export type AuthenticatedRequest = FastifyRequest & {
  user: { userId: number; sessionId: string };
};

/** Requests that change nothing need no CSRF token. */
const READ_ONLY = new Set(['GET', 'HEAD', 'OPTIONS']);

/** `Authorization: Bearer <token>`: the mobile app's access token. */
const BEARER = /^Bearer ([A-Za-z0-9_-]{43})$/;

/** Administration (the controllers under these paths) is for the web portal only: the app's token is refused there. */
export const WEB_ONLY_ROUTES =
  /^\/api\/v1\/(users|roles|role-assignments|access|policies|data-assignments|hierarchy|master-data|access-review)(\/|$)/;

/**
 * Different refused tokens from one address in a minute before it gets 429 instead of 401. Different ones, so a tab
 * whose session ended (dozens of map tiles with the same dead cookie) still gets its 401 and goes to the sign-in page.
 */
const FAILED_TOKENS_PER_MINUTE = 60;

/**
 * Deny by default: every route needs a live session unless marked @Public(). A browser tab proves it with its session
 * cookie, and a request that changes something must also carry the session's CSRF token, which a page on another site
 * cannot know. The mobile app sends its access token in the Authorization header instead: a browser never adds that
 * header by itself, so there is nothing to forge across sites and no CSRF token is needed.
 */
@Injectable()
export class SessionAuthGuard implements CanActivate {
  private readonly logger = new Logger(SessionAuthGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers.authorization;
    if (authorization !== undefined) {
      const access = BEARER.exec(authorization)?.[1];
      const session = access
        ? await this.sessions.authenticateAccess(access)
        : null;
      if (!session) {
        return this.refuse(context, authorization);
      }
      request.user = session;
      if (
        WEB_ONLY_ROUTES.test(
          request.routeOptions?.url ?? request.url.split('?')[0]!,
        )
      ) {
        throw new ForbiddenException(
          'Administration is available on the web portal only, not in the mobile app',
        );
      }
      return true;
    }
    const token = sessionToken(request);
    const session = token ? await this.sessions.authenticate(token) : null;
    if (!session) {
      // Why a browser's session was refused: no cookie for this tab, or a cookie no live session owns.
      this.logger.warn(
        `401 ${request.method} ${request.url}: ${token ? 'cookie matches no live session' : 'no session cookie for this tab'}` +
          ` (tab id ${request.headers[TAB_HEADER] ? 'sent' : 'missing'}, ${Object.keys(request.cookies ?? {}).length} cookies)`,
      );
      if (token) return this.refuse(context, token);
      throw new UnauthorizedException();
    }
    request.user = session; // known even if refused below, so the audit trail names who was refused
    if (
      !READ_ONLY.has(request.method) &&
      !this.sessions.csrfValid(session.sessionId, request.headers[CSRF_HEADER])
    ) {
      throw new ForbiddenException({
        code: 'CSRF_INVALID',
        message: 'The request did not carry a valid CSRF token',
      });
    }
    return true;
  }

  /**
   * 401 for a token no live session owns, counted per address (same atomic pattern as ApiThrottleGuard, with a
   * HyperLogLog so only different tokens count): an address trying many is answered 429 until its minute is over.
   */
  private async refuse(
    context: ExecutionContext,
    token: string,
  ): Promise<never> {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const key = `authfail:${request.ip}`;
    const replies = await this.redis
      .multi()
      .pfadd(key, createHash('sha256').update(token).digest('hex'))
      .expire(key, 60, 'NX')
      .pfcount(key)
      .ttl(key)
      .exec();
    if (Number(replies?.[2]?.[1] ?? 0) > FAILED_TOKENS_PER_MINUTE) {
      context
        .switchToHttp()
        .getResponse<FastifyReply>()
        .header('Retry-After', Math.max(1, Number(replies?.[3]?.[1] ?? 60)));
      throw new HttpException(
        'Too many requests. Wait a moment and try again.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    throw new UnauthorizedException();
  }
}
