import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { coversUser } from '../../auth/utils/admin-area.js';
import {
  AdminTransaction,
  type Actor,
} from '../../auth/services/admin-transaction.service.js';
import type { Tx } from '../../auth/services/auth-audit.service.js';
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import { PLACES, iso } from '../../auth/utils/assignment.js';
import type {
  AssignRoleDto,
  AssignmentListQuery,
} from '../dto/role-assignment.dto.js';
import { COUNT_CAP, type Page, matches } from '../../users/list-page.js';

/** ACTIVE: in force now. REVOKED: ended, by a revoke or because its last day has passed. */
export type AssignmentStatus = 'ACTIVE' | 'REVOKED';

/** A row of the list: an assignment, now or in the past. */
export type AssignmentRow = {
  id: number;
  userId: number;
  userName: string;
  username: string;
  roleCode: string;
  roleName: string;
  /** Where the user works now (Access management); a role has no place of its own. */
  places: string | null;
  from: string;
  until: string | null;
  givenBy: string;
  status: AssignmentStatus;
  reason: string;
  /** Why it was revoked, when it was. */
  note: string | null;
};

export type Options = {
  users: { id: number; name: string; username: string }[];
  roles: { id: number; code: string; name: string; permissions: string[] }[];
  /** What to call the resource and the action of a permission code. */
  resourceNames: Record<string, string>;
  actionNames: Record<string, string>;
};

const places = sql.raw(PLACES);

/**
 * Who holds which role (master.role_assignments). A role says what a user may do; where they may do it is set on the Access
 * management screen (master.data_assignment). An assignment starts when it is given. Nothing is ever deleted: an assignment
 * is revoked, and keeps who did it and why.
 */
@Injectable()
export class RoleAssignmentsService {
  constructor(private readonly admin: AdminTransaction) {}

  /**
   * The assignments of one status, a page of users at a time: each user with every assignment of theirs in that status, so a
   * user's roles are never split over two pages. Users by name (then id, as two may share a name), each user's assignments
   * newest first. The search keeps the users whose name, username or a role of that status matches; `userId` keeps one user.
   * `total` counts users.
   */
  list(
    actor: Actor,
    client: ClientInfo,
    q: AssignmentListQuery,
  ): Promise<Page<AssignmentRow>> {
    return this.admin.run(
      actor,
      client,
      'role_assignment.VIEW',
      async (tx) => {
        const inStatus = sql`(ra.valid_during @> now()) = ${q.status === 'ACTIVE'}`;
        const shown = sql`
          SELECT DISTINCT ra.user_id FROM master.role_assignments ra
            JOIN auth.users u ON u.user_id = ra.user_id
            JOIN master.roles r ON r.role_id = ra.role_id
           WHERE ${inStatus} AND ${coversUser(sql`ra.user_id`)}
             ${q.userId === undefined ? sql`` : sql`AND ra.user_id = ${q.userId}`}
             AND ${matches(q.q, sql`u.full_name`, sql`u.username`, sql`r.role_name`, sql`r.role_code`)}`;
        const { rows } = await tx.execute<AssignmentRow>(sql`
        WITH page AS (
          SELECT u.user_id, u.full_name FROM auth.users u WHERE u.user_id IN (${shown})
           ORDER BY u.full_name, u.user_id LIMIT ${q.limit} OFFSET ${q.offset})
        SELECT ra.assignment_id::int AS id, u.user_id::int AS "userId", u.full_name AS "userName", u.username, r.role_code AS "roleCode", r.role_name AS "roleName",
               ${places} AS places, ${iso(sql`lower(ra.valid_during)`)} AS "from", ${iso(sql`upper(ra.valid_during)`)} AS until,
               g.full_name AS "givenBy",
               ${q.status} AS status, ra.grant_reason AS reason, ra.revoke_reason AS note
          FROM page p
          JOIN master.role_assignments ra ON ra.user_id = p.user_id
          JOIN auth.users u ON u.user_id = ra.user_id
          JOIN master.roles r ON r.role_id = ra.role_id
          JOIN auth.users g ON g.user_id = ra.granted_by
         WHERE ${inStatus}
         ORDER BY p.full_name, p.user_id, lower(ra.valid_during) DESC, ra.assignment_id DESC`);
        const { rows: counted } = await tx.execute<{ n: number }>(
          sql`SELECT count(*)::int AS n FROM (${shown} LIMIT ${COUNT_CAP + 1}) capped`,
        );
        return { rows, total: counted[0]!.n };
      },
    );
  }

  /** What the form offers: the users who can be given a role, and the active roles with what each allows. */
  options(actor: Actor, client: ClientInfo): Promise<Options> {
    return this.admin.run(
      actor,
      client,
      'role_assignment.VIEW',
      async (tx) => {
        const users = await tx.execute<Options['users'][number]>(sql`
        SELECT user_id::int AS id, full_name AS name, username FROM auth.users
         WHERE status IN ('ACTIVE','PENDING') AND ${coversUser(sql`user_id`)} ORDER BY full_name, user_id`);
        const roles = await tx.execute<Options['roles'][number]>(sql`
        SELECT r.role_id::int AS id, r.role_code AS code, r.role_name AS name,
               COALESCE((SELECT array_agg(m.mapping_code ORDER BY m.mapping_code)
                           FROM master.role_resource_mapping rm
                           JOIN master.resource_action_mapping m ON m.resource_action_mapping_id = rm.resource_action_mapping_id AND m.is_active
                          WHERE rm.role_id = r.role_id), '{}') AS permissions
          FROM master.roles r WHERE r.is_active ORDER BY r.role_name, r.role_id`);
        const names = await tx.execute<
          Pick<Options, 'resourceNames' | 'actionNames'>
        >(sql`
        SELECT (SELECT COALESCE(jsonb_object_agg(resource_code, resource_name), '{}'::jsonb) FROM master.resources) AS "resourceNames",
               (SELECT COALESCE(jsonb_object_agg(action_code, action_name), '{}'::jsonb) FROM master.actions) AS "actionNames"`);
        return {
          users: users.rows,
          roles: roles.rows,
          ...names.rows[0]!,
        };
      },
    );
  }

  /** Gives the role now. It works where the user is placed on the Access management screen. Nobody gives a role stronger than their own. */
  assign(
    actor: Actor,
    client: ClientInfo,
    dto: AssignRoleDto,
  ): Promise<{ id: number }> {
    if (dto.userId === actor.userId) {
      throw new ConflictException('You cannot give a role to yourself');
    }
    const last = dto.until === undefined ? null : new Date(dto.until);
    if (last && last.getTime() <= Date.now()) {
      throw new BadRequestException('The end date must be in the future');
    }
    return this.admin.run(
      actor,
      client,
      'role_assignment.CREATE',
      async (tx) => {
        // The area first: a user outside it is refused the same way whether or not they exist.
        await this.admin.assertCoversUser(tx, dto.userId);
        const { rows: found } = await tx.execute<{
          userOk: boolean;
          roleOk: boolean;
        }>(sql`
        SELECT EXISTS (SELECT 1 FROM auth.users WHERE user_id = ${dto.userId} AND status IN ('ACTIVE','PENDING')) AS "userOk",
               EXISTS (SELECT 1 FROM master.roles WHERE role_id = ${dto.roleId} AND is_active) AS "roleOk"`);
        const { userOk, roleOk } = found[0]!;
        if (!userOk) {
          throw new NotFoundException('User not found');
        }
        if (!roleOk) {
          throw new NotFoundException('Role not found');
        }
        await this.admin.assertRoleWithin(tx, actor, dto.roleId);
        await this.refuseDuplicate(tx, dto.userId, dto.roleId);
        const { rows } = await tx.execute<{ id: number }>(sql`
        INSERT INTO master.role_assignments (user_id, role_id, valid_during, granted_by, grant_reason)
        VALUES (${dto.userId}, ${dto.roleId}, tstzrange(now(), ${last?.toISOString() ?? null}::timestamptz, '[)'), ${actor.userId}, ${dto.reason})
        RETURNING assignment_id::int AS id`);
        const { id } = rows[0]!;
        await this.admin.record(tx, actor, client, 'ROLE_ASSIGNED', {
          assignmentId: id,
          userId: dto.userId,
          roleId: dto.roleId,
        });
        return { id };
      },
    );
  }

  /** Ends the assignment now. The row stays as history. The last administrator keeps their role. */
  revoke(
    actor: Actor,
    client: ClientInfo,
    id: number,
    reason: string,
  ): Promise<void> {
    return this.admin.run(
      actor,
      client,
      'role_assignment.UPDATE',
      async (tx) => {
        const { rows } = await tx.execute<{ userId: number; roleId: number }>(sql`
        SELECT user_id::int AS "userId", role_id::int AS "roleId" FROM master.role_assignments
         WHERE assignment_id = ${id} AND valid_during @> now() FOR UPDATE`);
        if (!rows[0]) {
          throw new NotFoundException('Assignment not found');
        }
        await this.admin.assertCoversUser(tx, rows[0].userId);
        // Taking a role away is as strong as giving it.
        await this.admin.assertRoleWithin(tx, actor, rows[0].roleId);
        await this.admin.assertNotLastAdministrator(tx, { assignmentId: id });
        await tx.execute(sql`
        UPDATE master.role_assignments
           SET valid_during = tstzrange(lower(valid_during), now(), '[)'), revoked_by = ${actor.userId}, revoke_reason = ${reason}
         WHERE assignment_id = ${id}`);
        await this.admin.record(tx, actor, client, 'ROLE_ASSIGNMENT_REVOKED', {
          assignmentId: id,
        });
      },
    );
  }

  private async refuseDuplicate(
    tx: Tx,
    userId: number,
    roleId: number,
  ): Promise<void> {
    const { rows } = await tx.execute(sql`
      SELECT 1 FROM master.role_assignments
       WHERE user_id = ${userId} AND role_id = ${roleId} AND valid_during && tstzrange(now(), NULL) LIMIT 1`);
    if (rows[0]) {
      throw new ConflictException('This user already has this role');
    }
  }
}
