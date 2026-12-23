import { type SQL, sql } from 'drizzle-orm';

/**
 * The area of the person administering, as a condition on each row of a list. A person placed at the top (the authority)
 * covers everyone: that is asked once per query (an InitPlan), so the per-row check runs only for an area-limited person.
 * Without it a list of 10,000 users took seconds, as the check reads the session's places again for every row.
 */
const GLOBAL = sql`(SELECT master.admin_is_global())`;

/** The user of the row works only at places inside the person's area (a user placed nowhere is in every area). */
export const coversUser = (userId: SQL): SQL =>
  sql`(${GLOBAL} OR master.admin_covers_user(${userId}))`;

/** The place of the row is inside the person's area. */
export const coversNode = (nodeCd: SQL): SQL =>
  sql`(${GLOBAL} OR master.admin_covers_node(${nodeCd}))`;
