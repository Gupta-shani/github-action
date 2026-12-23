import { Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { coversUser } from '../../auth/utils/admin-area.js';
import {
  AdminTransaction,
  type Actor,
} from '../../auth/services/admin-transaction.service.js';
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import { PLACES, iso } from '../../auth/utils/assignment.js';
import type { AccessReviewQuery } from '../dto/role-assignment.dto.js';
import {
  type Page,
  matches,
  paged,
} from '../../users/list-page.js';

const places = sql.raw(PLACES);
/** Access not used for this many days is called unused (the screen says the same). */
export const STALE_DAYS = 90;

/** A user who holds a role now: what they hold, where they work, and when they last signed in. */
export type Reviewed = {
  userId: number;
  userName: string;
  username: string;
  roles: string[];
  places: string | null;
  /** The earliest start of the roles held now. */
  since: string;
  lastSignIn: string | null;
};

/** What the roles of a user allow, by resource. */
export type Effective = { resource: string; actions: string[] };

/**
 * A periodic look at who holds what, for the person who gives roles: the longest-unused access first. It only reads;
 * a role is taken away on the Role assignment screen.
 */
@Injectable()
export class AccessReviewService {
  constructor(private readonly admin: AdminTransaction) {}

  /** Newest user first, a page at a time; the search looks at the name, the username and the roles. `unused`: not signed in for STALE_DAYS days. */
  list(
    actor: Actor,
    client: ClientInfo,
    q: AccessReviewQuery,
  ): Promise<Page<Reviewed>> {
    return this.admin.run(
      actor,
      client,
      'access_review.VIEW',
      (tx) =>
        paged<Reviewed>(
          tx,
          sql`
        SELECT u.user_id::int AS "userId", u.full_name AS "userName", u.username,
               (SELECT array_agg(r.role_name ORDER BY r.role_name) FROM master.role_assignments o
                  JOIN master.roles r ON r.role_id = o.role_id
                 WHERE o.user_id = u.user_id AND o.valid_during @> now()) AS roles,
               ${places} AS places,
               ${iso(sql`(SELECT min(lower(o.valid_during)) FROM master.role_assignments o WHERE o.user_id = u.user_id AND o.valid_during @> now())`)} AS since,
               ${iso(sql`(SELECT c.last_login_at FROM auth.credentials c WHERE c.user_id = u.user_id)`)} AS "lastSignIn"`,
          sql`
          FROM (SELECT DISTINCT user_id FROM master.role_assignments WHERE valid_during @> now()) ra
          JOIN auth.users u ON u.user_id = ra.user_id AND u.status = 'ACTIVE'
         WHERE ${coversUser(sql`u.user_id`)}
           ${q.unused ? sql`AND NOT EXISTS (SELECT 1 FROM auth.credentials c WHERE c.user_id = u.user_id AND c.last_login_at >= now() - make_interval(days => ${STALE_DAYS}))` : sql``}
           AND ${matches(
             q.q,
             sql`u.full_name`,
             sql`u.username`,
             sql`(SELECT string_agg(r.role_name, ' ') FROM master.role_assignments o JOIN master.roles r ON r.role_id = o.role_id
                   WHERE o.user_id = u.user_id AND o.valid_during @> now())`,
           )}`,
          sql`u.user_id DESC`,
          q,
        ),
    );
  }

  /** What the user may do, from the roles held now. */
  effective(
    actor: Actor,
    client: ClientInfo,
    userId: number,
  ): Promise<Effective[]> {
    return this.admin.run(
      actor,
      client,
      'access_review.VIEW',
      async (tx) => {
        // The area first: a user outside it is refused the same way whether or not they exist.
        await this.admin.assertCoversUser(tx, userId);
        const { rows: found } = await tx.execute(
          sql`SELECT 1 FROM auth.users WHERE user_id = ${userId}`,
        );
        if (!found[0]) {
          throw new NotFoundException('User not found');
        }
        const { rows } = await tx.execute<Effective>(sql`
        SELECT re.resource_name AS resource, array_agg(DISTINCT a.action_name ORDER BY a.action_name) AS actions
          FROM master.role_assignments ra
          JOIN master.roles r ON r.role_id = ra.role_id AND r.is_active
          JOIN master.role_resource_mapping rm ON rm.role_id = r.role_id
          JOIN master.resource_action_mapping m ON m.resource_action_mapping_id = rm.resource_action_mapping_id AND m.is_active
          JOIN master.resources re ON re.resource_id = m.resource_id AND re.is_active
          JOIN master.actions a ON a.action_id = m.action_id AND a.is_active
         WHERE ra.user_id = ${userId} AND ra.valid_during @> now()
         GROUP BY re.resource_code, re.resource_name ORDER BY re.resource_name`);
        return rows;
      },
    );
  }
}
