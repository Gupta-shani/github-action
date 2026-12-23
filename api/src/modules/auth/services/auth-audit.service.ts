import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DB, type Database } from '../../../db/db.module.js';
import type { ClientInfo } from '../decorators/client-info.js';
import { type AuditOutcome, writeEvent } from '../utils/audit-event.js';

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
type AuditOptions = {
  category?: 'AUTH' | 'ADMIN';
  userId?: number | undefined;
  sessionId?: string | undefined;
  detail?: object;
};

/** Writes authentication events to audit.events with the caller's IP, user agent and forwarded chain. */
@Injectable()
export class AuthAudit {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** One transaction that tells the audit trigger which request, user and screen caused the row changes. */
  transaction<T>(
    client: ClientInfo,
    userId: number | undefined,
    work: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('audit.request_id', ${client.requestId}, true),
                                  set_config('audit.user_id', ${userId === undefined ? '' : String(userId)}, true),
                                  set_config('audit.screen', ${client.screen ?? ''}, true)`);
      return work(tx);
    });
  }

  /** Pass the transaction as `db` to commit the event together with the change it describes. */
  async record(
    client: ClientInfo,
    eventType: string,
    outcome: AuditOutcome,
    { category = 'AUTH', userId, sessionId, detail = {} }: AuditOptions = {},
    db: Pick<Database, 'execute'> = this.db,
  ): Promise<void> {
    await writeEvent(
      db,
      client,
      category,
      eventType,
      outcome,
      { userId, sessionId },
      detail,
    );
  }
}
