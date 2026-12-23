import { sql } from 'drizzle-orm';
import type { Actor } from '../auth/services/admin-transaction.service.js';
import type { Tx } from '../auth/services/auth-audit.service.js';
import type { ClientInfo } from '../auth/decorators/client-info.js';

export type SurveyEvent =
  | 'SUBMITTED'
  | 'RESUBMITTED'
  | 'AUTO_APPROVED'
  | 'REVIEW_APPROVED'
  | 'REVIEW_RETURNED'
  | 'REVIEW_REJECTED'
  | 'REVIEW_MODE_ON'
  | 'REVIEW_MODE_OFF'
  | 'REVIEWER_ADDED'
  | 'REVIEWER_REMOVED'
  /** One row for a change to many schemes at once (who, why, how many); not one per scheme. */
  | 'REVIEWERS_ASSIGNED'
  | 'FORM_SAVED'
  | 'FORM_PUBLISHED'
  | 'FORM_DISCARDED'
  | 'PHOTO_UPLOADED'
  | 'REFUSED'
  | 'CONFLICT';

export interface LogEntry {
  event: SurveyEvent;
  schemeCd?: number | null;
  layerId?: number | null;
  featureId?: number | null;
  submissionId?: number | null;
  formId?: number | null;
  /** Web or app is read from the session; SYSTEM marks what the portal did by itself. */
  system?: boolean;
  reason?: string | null;
  detail?: object;
}

/**
 * One row of survey.log, the survey history kept forever. Written in the transaction of the change it describes (opened with
 * GisAccess.tx, so the session's role, channel and device come from survey.session_info()).
 */
export async function writeLog(
  tx: Pick<Tx, 'execute'>,
  client: ClientInfo,
  actor: Actor,
  entry: LogEntry,
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO survey.log (event, scheme_cd, layer_id, feature_id, submission_id, form_id, user_id, role_id, session_id,
                            request_id, channel, device_id, ip_address, reason, detail)
    SELECT ${entry.event}, ${entry.schemeCd ?? null}, ${entry.layerId ?? null}, ${entry.featureId ?? null}, ${entry.submissionId ?? null},
           ${entry.formId ?? null}, ${actor.userId}, si.role_id, ${actor.sessionId}::uuid, ${client.requestId}::uuid,
           ${entry.system ? sql`'SYSTEM'` : sql`COALESCE(si.channel, 'WEB')`}, si.device_id, ${client.ip ?? null}::inet,
           ${entry.reason ?? null}, ${JSON.stringify(entry.detail ?? {})}::jsonb
      FROM (SELECT 1) one LEFT JOIN survey.session_info() si ON TRUE`);
}
