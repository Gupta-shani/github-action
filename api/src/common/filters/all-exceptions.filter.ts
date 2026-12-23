import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { noteFailure } from '../../modules/auth/services/request-audit.service.js';
import { describeError } from '../utils/describe-error.js';

/** Postgres error codes that mean "the request was wrong" or "try again", not "the server is broken". */
const PG_STATUS: Record<string, [number, string]> = {
  '22P02': [HttpStatus.BAD_REQUEST, 'A value in the request is not valid'],
  '22003': [HttpStatus.BAD_REQUEST, 'A number in the request is out of range'],
  '23503': [
    HttpStatus.CONFLICT,
    'The request refers to something that does not exist',
  ],
  '23505': [HttpStatus.CONFLICT, 'That value is already in use'],
  '23514': [HttpStatus.BAD_REQUEST, 'A value in the request is not allowed'],
  // An exclusion rule, e.g. one live assignment of a role per user: the same conflict as a unique one.
  '23P01': [HttpStatus.CONFLICT, 'That value is already in use'],
  '28000': [HttpStatus.UNAUTHORIZED, 'Sign in again'],
  // Only for the table of a layer (gis.f_<id>) replaced or deleted a moment ago: see layerGone.
  '42P01': [
    HttpStatus.NOT_FOUND,
    'This layer is no longer available. Reload the page',
  ],
  '57014': [
    HttpStatus.SERVICE_UNAVAILABLE,
    'The request took too long. Try again',
  ],
};

/** A unique rule with a message of its own, by the name of the index. */
const UNIQUE_MESSAGE: Record<string, string> = {
  uq_users_active_mobile:
    'This mobile number is already used by another active user',
};

const pgCode = (error: unknown): string | undefined =>
  [error, (error as { cause?: unknown } | null)?.cause]
    .map((e) => (e as { code?: unknown } | null)?.code)
    .find((code): code is string => typeof code === 'string');

/**
 * A missing table is a gone layer only when it is a layer's own table (relation "gis.f_80" does not exist). Any other
 * missing table (a migration not run) is a server fault, logged as one, not a misleading "layer" message.
 */
const layerGone = (error: unknown): boolean =>
  [error, (error as { cause?: unknown } | null)?.cause].some((e) =>
    /relation "(gis\.)?f_\d+" does not exist/.test(
      String((e as { message?: unknown } | null)?.message ?? ''),
    ),
  );

/** The answer for a Postgres error the caller can act on, or undefined for a server fault. */
const knownPg = (error: unknown): [number, string] | undefined => {
  const code = pgCode(error) ?? '';
  return code === '42P01' && !layerGone(error) ? undefined : PG_STATUS[code];
};

/**
 * The one place an error becomes a response. Refusals the code raised on purpose (HttpException) go out as they are.
 * Anything else is logged in full with the request id and answered without any internal detail: no SQL, no stack, no path.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  catch(error: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const reply = http.getResponse<FastifyReply>();
    if (reply.sent) {
      // The response had already started (a download, say): nothing more can be said to the client.
      this.logger.error(
        `${request.method} ${request.url} [request ${request.id}] failed after the response started\n${describeError(error)}`,
      );
      return;
    }

    if (error instanceof HttpException) {
      const body = error.getResponse();
      noteFailure(
        request,
        typeof body === 'string'
          ? body
          : (body as { message?: unknown }).message,
      );
      void reply
        .status(error.getStatus())
        .send(
          typeof body === 'string'
            ? { statusCode: error.getStatus(), message: body }
            : body,
        );
      return;
    }

    const known = knownPg(error);
    const [status, fallback] = known ?? [
      HttpStatus.INTERNAL_SERVER_ERROR,
      'Something went wrong. Try again',
    ];
    const constraint = [error, (error as { cause?: unknown } | null)?.cause]
      .map((e) => (e as { constraint?: unknown } | null)?.constraint)
      .find((c): c is string => typeof c === 'string');
    const message = (constraint && UNIQUE_MESSAGE[constraint]) || fallback;
    noteFailure(request, message);
    const where = `${request.method} ${request.url} [request ${request.id}] -> ${status}\n${describeError(error)}`;
    if (!known || status >= 500) {
      this.logger.error(where);
    } else {
      // Answered as the caller's mistake, but a missing table or a broken rule can also be a bug: say what it was.
      this.logger.warn(where);
    }
    void reply
      .status(status)
      .send({ statusCode: status, message, requestId: request.id });
  }
}
