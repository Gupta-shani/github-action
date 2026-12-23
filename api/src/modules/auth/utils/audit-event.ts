import { sql } from 'drizzle-orm';
import type { Database } from '../../../db/db.module.js';
import type { ClientInfo } from '../decorators/client-info.js';

export type AuditOutcome = 'SUCCESS' | 'DENIED' | 'FAILURE';
export type AuditCategory =
  'AUTH' | 'DECISION' | 'DATA' | 'EXPORT' | 'ADMIN' | 'SYSTEM';

/** The outcomes of the events written for each request still being answered, so the request log does not write a second one. */
const written = new Map<string, AuditOutcome[]>();
/**
 * An event written after its request was answered (an SMS sent in the background) is never taken. Past this many entries
 * the oldest is forgotten, so those cannot pile up; at worst a request then gets a second, request-log event.
 */
const MAX_WRITTEN = 10_000;

/** Writes one row of audit.events, with the screen the request came from. Pass a transaction to commit it with the change. */
export async function writeEvent(
  db: Pick<Database, 'execute'>,
  client: ClientInfo,
  category: AuditCategory,
  eventType: string,
  outcome: AuditOutcome,
  who: { userId?: number | undefined; sessionId?: string | undefined },
  detail: object,
): Promise<void> {
  await db.execute(sql`SELECT audit.log_event(${category}, ${eventType}, ${outcome}, NULL, NULL, ${JSON.stringify(detail)}::jsonb,
                              ${client.ip ?? null}::inet, ${who.userId ?? null}::bigint, ${who.sessionId ?? null}::uuid,
                              ${client.requestId}::uuid, ${client.userAgent ?? null}::text, ${client.forwardedFor ?? null}::text)
                         FROM (SELECT set_config('audit.screen', ${client.screen ?? ''}, true)) screen`);
  written.set(client.requestId, [
    ...(written.get(client.requestId) ?? []),
    outcome,
  ]);
  if (written.size > MAX_WRITTEN) {
    written.delete(written.keys().next().value!);
  }
}

/** The outcomes written for a request so far; forgets them (called once, when the request is answered). */
export function takeWritten(requestId: string): AuditOutcome[] {
  const outcomes = written.get(requestId) ?? [];
  written.delete(requestId);
  return outcomes;
}
