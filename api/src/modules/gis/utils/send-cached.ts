import { HttpStatus } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { etagMatches, etagOf } from '../../../common/utils/etag.js';

/**
 * Answers with an ETag of the body (so it differs per caller wherever the body does). A page or app that keeps the
 * answer asks again with If-None-Match: while nothing changed, the answer is a 304 of a few bytes.
 */
export function sendCached(
  reply: FastifyReply,
  body: unknown,
  ifNoneMatch: string | undefined,
) {
  const json = JSON.stringify(body);
  const etag = etagOf(json);
  reply.header('Cache-Control', 'private, no-cache').header('ETag', etag);
  return etagMatches(ifNoneMatch, etag)
    ? reply.status(HttpStatus.NOT_MODIFIED).send()
    : reply.type('application/json; charset=utf-8').send(json);
}
