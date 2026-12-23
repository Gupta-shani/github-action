import { Inject, Injectable, Logger } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { DB, type Database } from '../../../db/db.module.js';
import { clientInfo } from '../decorators/client-info.js';
import type { AuthenticatedRequest } from '../guards/session-auth.guard.js';
import {
  type AuditCategory,
  type AuditOutcome,
  takeWritten,
  writeEvent,
} from '../utils/audit-event.js';
import { describeError } from '../../../common/utils/describe-error.js';

/** Not worth an event: map tiles and fonts that were served, the page's session check, the load balancer's health check. */
/** Map data asked for on every move of the map (tiles, label fonts, plots to snap to): only a failure is recorded. */
const QUIET = /\/gis\/layers\/(tiles|fonts)\/|\/survey\/map-changes\/snap$/;
/** POSTs that only read (a preview of a divide, a check of a new plot): recorded as VIEWED, not CHANGED. */
const READS = /^\/api\/v1\/survey\/map-changes\/(cut|new-plot\/check)$/;
const SKIP = /^\/api\/v1\/(session|health)$/;
/** Sign-in of the web and of the mobile app. */
const AUTH = /^\/api\/v1\/(mobile\/)?auth\//;

/** A one-time download link is the permission itself: it never goes into a log or the audit trail. */
const TICKET = /(\/gis\/downloads\/)[^/?]+/;
const SECRET_PARAMS = new Set(['ticket']);
export const redactPath = (url: string): string =>
  url.replace(TICKET, '$1[redacted]');

/** Why a request failed, as the error filter answered it. */
const reasons = new WeakMap<FastifyRequest, string>();
export const noteFailure = (
  request: FastifyRequest,
  message: unknown,
): void => {
  reasons.set(
    request,
    (Array.isArray(message) ? message.join('; ') : String(message)).slice(
      0,
      500,
    ),
  );
};

const short = (values: unknown): Record<string, string> =>
  Object.fromEntries(
    Object.entries((values as Record<string, unknown>) ?? {}).map(([k, v]) => [
      k,
      SECRET_PARAMS.has(k) ? '[redacted]' : String(v).slice(0, 200),
    ]),
  );

/**
 * Every answered API request is in audit.events. A request whose code already wrote its own event (USER_CREATED, a
 * download, a refusal, ...) gets nothing more; any other gets one here: VIEWED for a read, CHANGED for a change no code
 * described, and REQUEST_DENIED / REQUEST_REJECTED / REQUEST_FAILED when it failed (also when its own event of success
 * was rolled back with the work).
 */
@Injectable()
export class RequestAudit {
  private readonly logger = new Logger(RequestAudit.name);

  constructor(@Inject(DB) private readonly db: Database) {}

  async record(
    request: FastifyRequest,
    status: number,
    ms: number,
  ): Promise<void> {
    const written = takeWritten(request.id);
    const path = redactPath(request.url.split('?')[0]!);
    const failed = status >= 400;
    if (
      request.method === 'OPTIONS' ||
      SKIP.test(path) ||
      (!failed && QUIET.test(path))
    )
      return;
    if (
      failed
        ? written.some((outcome) => outcome !== 'SUCCESS')
        : written.length > 0
    )
      return;

    const [eventType, outcome]: [string, AuditOutcome] = !failed
      ? [
          request.method === 'GET' ||
          request.method === 'HEAD' ||
          READS.test(path)
            ? 'VIEWED'
            : 'CHANGED',
          'SUCCESS',
        ]
      : status === 401 || status === 403
        ? ['REQUEST_DENIED', 'DENIED']
        : status < 500
          ? ['REQUEST_REJECTED', 'FAILURE']
          : ['REQUEST_FAILED', 'FAILURE'];
    const category: AuditCategory = /^\/api\/v1\/(gis|dashboard)(\/|$)/.test(
      path,
    )
      ? 'DATA'
      : AUTH.test(path)
        ? 'AUTH'
        : 'ADMIN';
    const route = request.routeOptions.url ?? path;
    const detail = {
      method: request.method,
      route,
      params: short(request.params),
      query: short(request.query),
      status,
      ms,
      ...(reasons.has(request) && { reason: reasons.get(request) }),
    };
    await writeEvent(
      this.db,
      clientInfo(request),
      category,
      eventType,
      outcome,
      (request as Partial<AuthenticatedRequest>).user ?? {},
      detail,
    ).catch((error: unknown) =>
      this.logger.error(
        `audit event of request ${request.id} not written\n${describeError(error)}`,
      ),
    );
  }
}
