import { createHash } from 'node:crypto';

/** A strong ETag that names exactly this content. */
export const etagOf = (content: string): string =>
  `"${createHash('sha1').update(content).digest('base64url')}"`;

/**
 * Whether an If-None-Match header names this ETag: the header may list several tags, weak (W/"...") or strong, or be
 * "*". A proxy that compresses the answer (nginx gzip) turns the ETag it passes on into a weak one.
 */
export const etagMatches = (
  header: string | undefined,
  etag: string,
): boolean =>
  !!header &&
  header.split(',').some((tag) => {
    const value = tag.trim();
    return value === '*' || value.replace(/^W\//, '') === etag;
  });
