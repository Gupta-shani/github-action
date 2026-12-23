import { type ExecutionContext, createParamDecorator } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

/** Everything recorded about the caller. requestId ties together every audit row written for one HTTP call. */
export interface ClientInfo {
  requestId: string;
  ip: string | undefined;
  userAgent: string | undefined;
  forwardedFor: string | undefined;
  /** Set by a proxy that announces itself. */
  via: string | undefined;
  /** The portal screen the request came from (X-Screen, said by the browser): its menu name, such as "Users". */
  screen: string | undefined;
}

const SCREEN = /^[\w\-./ ,&()]{1,150}$/;

/** With "trust proxy" set to 1 (see trust-proxy.ts), request.ip is the client address the single trusted proxy saw. */
export function clientInfo(request: FastifyRequest): ClientInfo {
  return {
    // The id Fastify gave the request (a random UUID, see main.ts), so the audit rows, the log lines and the response header agree.
    requestId: request.id,
    ip: request.ip,
    userAgent: request.headers['user-agent']?.slice(0, 512),
    forwardedFor: request.headers['x-forwarded-for']?.toString().slice(0, 512),
    via: request.headers.via?.slice(0, 512),
    screen: [request.headers['x-screen']].find(
      (s): s is string => typeof s === 'string' && SCREEN.test(s),
    ),
  };
}

export const Client = createParamDecorator(
  (_: unknown, context: ExecutionContext): ClientInfo =>
    clientInfo(context.switchToHttp().getRequest<FastifyRequest>()),
);

/**
 * True only for a call made from this machine itself. request.ip is already the client address resolved through the
 * trusted proxy (see trust-proxy.ts), so a proxy that adds X-Forwarded-For (ng serve's proxy does) still counts as local
 * when the client really is local, and a remote client behind the proxy resolves to its own address. A Via header is not
 * a trusted proxy's doing, so it still refuses.
 */
export function isLocalClient(client: ClientInfo): boolean {
  return (
    !client.via &&
    (client.ip === '127.0.0.1' ||
      client.ip === '::1' ||
      client.ip === '::ffff:127.0.0.1')
  );
}
