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
import type { CreateRoleDto, RoleDto } from '../dto/role.dto.js';
import {
  type ListQuery,
  type Page,
  matches,
  paged,
} from '../../users/list-page.js';

export type Role = {
  id: number;
  code: string;
  name: string;
  description: string | null;
  system: boolean;
  active: boolean;
  /** The permissions the role carries, as mapping codes ("gis_file.VIEW"). */
  permissions: string[];
  /** Users in the person's area who hold the role now. */
  users: number;
  /** Assigned at any time, asked for, or named by a policy: such a role can only be made inactive. */
  used: boolean;
};

/** One thing a role can be allowed to do. */
export type Permission = {
  code: string;
  resource: string;
  resourceName: string;
  action: string;
  actionName: string;
};

/** A user who holds a role now, and where. */
export type RoleUser = {
  assignmentId: number;
  userName: string;
  username: string;
  /** Where the user works (Access management). */
  places: string | null;
  from: string;
  until: string | null;
};

const places = sql.raw(PLACES);

/**
 * Roles (master.roles) and what each may do (master.role_resource_mapping). A permission is given to a role, never to
 * a user: a user gets it by holding the role. System roles are part of the installation and cannot be changed here.
 */
@Injectable()
export class RolesService {
  constructor(private readonly admin: AdminTransaction) {}

  /** One page of the roles, newest first; the words are looked for in the code, the name and the description. */
  list(actor: Actor, client: ClientInfo, q: ListQuery): Promise<Page<Role>> {
    return this.admin.run(actor, client, 'role_admin.VIEW', (tx) =>
      paged<Role>(
        tx,
        sql`SELECT r.role_id::int AS id, r.role_code AS code, r.role_name AS name, r.description, r.is_system AS system, r.is_active AS active,
               COALESCE((SELECT array_agg(m.mapping_code ORDER BY m.mapping_code)
                           FROM master.role_resource_mapping rm
                           JOIN master.resource_action_mapping m ON m.resource_action_mapping_id = rm.resource_action_mapping_id AND m.is_active
                          WHERE rm.role_id = r.role_id), '{}') AS permissions,
               (SELECT count(DISTINCT ra.user_id)::int FROM master.role_assignments ra
                 WHERE ra.role_id = r.role_id AND ra.valid_during @> now() AND ${coversUser(sql`ra.user_id`)}) AS users,
               (EXISTS (SELECT 1 FROM master.role_assignments ra WHERE ra.role_id = r.role_id)
                OR EXISTS (SELECT 1 FROM master.policies p WHERE p.role_id = r.role_id)) AS used`,
        sql`FROM master.roles r WHERE ${matches(q.q, sql`r.role_code`, sql`r.role_name`, sql`r.description`)}`,
        sql`r.role_id DESC`,
        q,
      ),
    );
  }

  /** Everything a role can be allowed to do: each active action of each active resource. */
  permissions(actor: Actor, client: ClientInfo): Promise<Permission[]> {
    return this.admin.run(
      actor,
      client,
      'role_admin.VIEW',
      async (tx) => {
        const { rows } = await tx.execute<Permission>(sql`
        SELECT m.mapping_code AS code, re.resource_code AS resource, re.resource_name AS "resourceName", a.action_code AS action, a.action_name AS "actionName"
          FROM master.resource_action_mapping m
          JOIN master.resources re ON re.resource_id = m.resource_id AND re.is_active
          JOIN master.actions a ON a.action_id = m.action_id AND a.is_active
         WHERE m.is_active ORDER BY re.resource_code, a.action_id`);
        return rows;
      },
    );
  }

  create(
    actor: Actor,
    client: ClientInfo,
    dto: CreateRoleDto,
  ): Promise<{ id: number }> {
    return this.admin.run(
      actor,
      client,
      'role_admin.CREATE',
      async (tx) => {
        const { rows } = await tx.execute<{ id: number }>(sql`
        INSERT INTO master.roles (role_code, role_name, description, is_active)
        VALUES (${dto.code}, ${dto.name}, ${dto.description ?? null}, ${dto.active})
        ON CONFLICT (role_code) DO NOTHING RETURNING role_id::int AS id`);
        if (!rows[0]) {
          throw new ConflictException('A role with this code already exists');
        }
        await this.setPermissions(tx, actor, rows[0].id, dto.permissions);
        await this.admin.record(tx, actor, client, 'ROLE_CREATED', {
          roleId: rows[0].id,
          code: dto.code,
          permissions: dto.permissions,
        });
        return rows[0];
      },
    );
  }

  update(
    actor: Actor,
    client: ClientInfo,
    id: number,
    dto: RoleDto,
  ): Promise<void> {
    return this.admin.run(
      actor,
      client,
      'role_admin.UPDATE',
      async (tx) => {
        await this.lockEditable(tx, id, actor);
        await tx.execute(sql`
        UPDATE master.roles SET role_name = ${dto.name}, description = ${dto.description ?? null}, is_active = ${dto.active}
         WHERE role_id = ${id}`);
        await this.setPermissions(tx, actor, id, dto.permissions);
        await this.admin.record(tx, actor, client, 'ROLE_UPDATED', {
          roleId: id,
          active: dto.active,
          permissions: dto.permissions,
        });
      },
    );
  }

  /** The users in the person's area who hold the role now, with where each works: by name, a page at a time. */
  users(
    actor: Actor,
    client: ClientInfo,
    id: number,
    q: ListQuery,
  ): Promise<Page<RoleUser>> {
    return this.admin.run(
      actor,
      client,
      'role_admin.VIEW',
      async (tx) => {
        const { rows: role } = await tx.execute(
          sql`SELECT 1 FROM master.roles WHERE role_id = ${id}`,
        );
        if (!role[0]) {
          throw new NotFoundException('Role not found');
        }
        return paged<RoleUser>(
          tx,
          sql`
        SELECT ra.assignment_id::int AS "assignmentId", u.full_name AS "userName", u.username, ${places} AS "places",
               ${iso(sql`lower(ra.valid_during)`)} AS "from", ${iso(sql`upper(ra.valid_during)`)} AS until`,
          sql`
          FROM master.role_assignments ra
          JOIN auth.users u ON u.user_id = ra.user_id
         WHERE ra.role_id = ${id} AND ra.valid_during @> now() AND ${coversUser(sql`ra.user_id`)}
           AND ${matches(q.q, sql`u.full_name`, sql`u.username`)}`,
          sql`u.full_name, ra.assignment_id`,
          q,
        );
      },
    );
  }

  /** Only a role nothing points at can go. Its permissions go with it. */
  remove(actor: Actor, client: ClientInfo, id: number): Promise<void> {
    return this.admin.run(
      actor,
      client,
      'role_admin.DELETE',
      async (tx) => {
        await this.lockEditable(tx, id, actor);
        const { rows } = await tx.execute(sql`
        SELECT 1 WHERE EXISTS (SELECT 1 FROM master.role_assignments WHERE role_id = ${id})
                    OR EXISTS (SELECT 1 FROM master.policies WHERE role_id = ${id})`);
        if (rows[0]) {
          throw new ConflictException(
            'This role was given to users or is used by a policy. Make it inactive instead',
          );
        }
        await tx.execute(sql`DELETE FROM master.roles WHERE role_id = ${id}`);
        await this.admin.record(tx, actor, client, 'ROLE_DELETED', {
          roleId: id,
        });
      },
    );
  }

  /** Holds the role until the transaction ends. A system role is refused, and so is a role the person holds: nobody widens their own access. */
  private async lockEditable(tx: Tx, id: number, actor: Actor): Promise<void> {
    const { rows } = await tx.execute<{ system: boolean }>(
      sql`SELECT is_system AS system FROM master.roles WHERE role_id = ${id} FOR UPDATE`,
    );
    if (!rows[0]) {
      throw new NotFoundException('Role not found');
    }
    if (rows[0].system) {
      throw new ConflictException('A system role cannot be changed');
    }
    const { rows: held } = await tx.execute(sql`
      SELECT 1 FROM master.role_assignments
       WHERE user_id = ${actor.userId} AND role_id = ${id} AND valid_during @> now() LIMIT 1`);
    if (held[0]) {
      throw new ConflictException(
        'You hold this role, so you cannot change it. Ask another administrator',
      );
    }
  }

  /**
   * Makes the role carry exactly these permissions among the active ones, touching only the rows that differ so the audit shows the change. A tick on an inactive permission stays, for when it is active again.
   * The role that results must be within the person's own role: nobody makes a role stronger than the one they work with.
   */
  private async setPermissions(
    tx: Tx,
    actor: Actor,
    roleId: number,
    codes: string[],
  ): Promise<void> {
    const list = sql`string_to_array(${codes.join(',')}, ',')`;
    const known = await tx.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM master.resource_action_mapping WHERE is_active AND mapping_code = ANY(${list})`);
    if (known.rows[0]?.n !== codes.length) {
      throw new BadRequestException('Unknown permission');
    }
    await tx.execute(sql`
      DELETE FROM master.role_resource_mapping rm USING master.resource_action_mapping m
       WHERE rm.role_id = ${roleId} AND m.resource_action_mapping_id = rm.resource_action_mapping_id
         AND m.is_active AND NOT (m.mapping_code = ANY(${list}))`);
    await tx.execute(sql`
      INSERT INTO master.role_resource_mapping (role_id, resource_action_mapping_id)
      SELECT ${roleId}::bigint, m.resource_action_mapping_id FROM master.resource_action_mapping m
       WHERE m.is_active AND m.mapping_code = ANY(${list})
      ON CONFLICT DO NOTHING`);
    await this.admin.assertRoleWithin(tx, actor, roleId);
  }
}
