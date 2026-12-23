import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import {
  AdminTransaction,
  type Actor,
} from '../../auth/services/admin-transaction.service.js';
import type { Tx } from '../../auth/services/auth-audit.service.js';
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import { type ListQuery, type Page, matches, paged } from '../../users/list-page.js';
import type {
  ActionDto,
  CreateActionDto,
  CreatePermissionDto,
  CreateResourceDto,
  PermissionDto,
  PermissionListQuery,
  ResourceDto,
  ResourceListQuery,
} from '../dto/catalog.dto.js';

export type Action = {
  id: number;
  code: string;
  name: string;
  active: boolean;
  /** One of the actions the portal's own screens check. */
  system: boolean;
  /** Resources that have this action. */
  used: number;
};

export type Resource = {
  id: number;
  code: string;
  name: string;
  description: string | null;
  /** A screen of the portal itself: it cannot be made inactive or deleted. */
  system: boolean;
  active: boolean;
  /** Permissions (actions) the resource has. */
  permissions: number;
};

export type Permission = {
  id: number;
  code: string;
  description: string | null;
  resourceId: number;
  resource: string;
  action: string;
  active: boolean;
  /** An action of a screen of the portal itself: it cannot be made inactive or deleted. */
  system: boolean;
  roles: number;
  policies: number;
};

/** A resource or an action as a choice in a list. */
export type CatalogChoice = { id: number; code: string; name: string; system: boolean };


/**
 * What can be protected and how: actions (master.actions), resources (master.resources) and the permissions made of
 * the two (master.resource_action_mapping). Codes never change, because permission codes ("gis_file.VIEW") are built
 * from them and the portal's screens check those codes. Nothing that is in use is deleted: it is made inactive, and
 * the permission check then refuses it at once.
 */
@Injectable()
export class CatalogService {
  constructor(private readonly admin: AdminTransaction) {}

  /** One page of the actions, newest first; the words are looked for in the code and the name. */
  actions(actor: Actor, client: ClientInfo, q: ListQuery): Promise<Page<Action>> {
    return this.admin.run(actor, client, 'action_admin.VIEW', (tx) =>
      paged<Action>(
        tx,
        sql`SELECT a.action_id::int AS id, a.action_code AS code, a.action_name AS name, a.is_active AS active, a.is_system AS system,
               (SELECT count(*)::int FROM master.resource_action_mapping m WHERE m.action_id = a.action_id) AS used`,
        sql`FROM master.actions a WHERE ${matches(q.q, sql`a.action_code`, sql`a.action_name`)}`,
        sql`a.action_id DESC`,
        q,
      ),
    );
  }

  createAction(
    actor: Actor,
    client: ClientInfo,
    dto: CreateActionDto,
  ): Promise<{ id: number }> {
    return this.admin.run(
      actor,
      client,
      'action_admin.CREATE',
      async (tx) => {
        const { rows } = await tx.execute<{ id: number }>(sql`
        INSERT INTO master.actions (action_code, action_name, is_active) VALUES (${dto.code}, ${dto.name}, ${dto.active})
        ON CONFLICT (action_code) DO NOTHING RETURNING action_id::int AS id`);
        if (!rows[0]) {
          throw new ConflictException(
            'An action with this code already exists',
          );
        }
        await this.admin.record(tx, actor, client, 'ACTION_CREATED', {
          actionId: rows[0].id,
          code: dto.code,
        });
        return rows[0];
      },
    );
  }

  updateAction(
    actor: Actor,
    client: ClientInfo,
    id: number,
    dto: ActionDto,
  ): Promise<void> {
    return this.admin.run(
      actor,
      client,
      'action_admin.UPDATE',
      async (tx) => {
        const action = await this.lockAction(tx, id);
        if (action.system && !dto.active) {
          throw new ConflictException(
            'A built-in action cannot be made inactive',
          );
        }
        await tx.execute(
          sql`UPDATE master.actions SET action_name = ${dto.name}, is_active = ${dto.active} WHERE action_id = ${id}`,
        );
        await this.admin.record(tx, actor, client, 'ACTION_UPDATED', {
          actionId: id,
          active: dto.active,
        });
      },
    );
  }

  removeAction(actor: Actor, client: ClientInfo, id: number): Promise<void> {
    return this.admin.run(
      actor,
      client,
      'action_admin.DELETE',
      async (tx) => {
        const action = await this.lockAction(tx, id);
        if (action.system) {
          throw new ConflictException('A built-in action cannot be deleted');
        }
        const { rows } = await tx.execute(
          sql`SELECT 1 FROM master.resource_action_mapping WHERE action_id = ${id} LIMIT 1`,
        );
        if (rows[0]) {
          throw new ConflictException(
            'This action is used on a resource. Make it inactive instead',
          );
        }
        await tx.execute(
          sql`DELETE FROM master.actions WHERE action_id = ${id}`,
        );
        await this.admin.record(tx, actor, client, 'ACTION_DELETED', {
          actionId: id,
        });
      },
    );
  }

  /** One page of the resources, newest first: one resource, or the ones whose code, name or description hold the words. */
  resources(actor: Actor, client: ClientInfo, q: ResourceListQuery): Promise<Page<Resource>> {
    return this.admin.run(actor, client, 'resource_admin.VIEW', (tx) =>
      paged<Resource>(
        tx,
        sql`SELECT r.resource_id::int AS id, r.resource_code AS code, r.resource_name AS name, r.description, r.is_system AS system, r.is_active AS active,
               (SELECT count(*)::int FROM master.resource_action_mapping m WHERE m.resource_id = r.resource_id) AS permissions`,
        sql`FROM master.resources r
         WHERE ${q.id === undefined ? sql`TRUE` : sql`r.resource_id = ${q.id}`}
           AND ${matches(q.q, sql`r.resource_code`, sql`r.resource_name`, sql`r.description`)}`,
        sql`r.resource_id DESC`,
        q,
      ),
    );
  }

  /** Every resource by name, for the filter of the resources screen. */
  resourceChoices(actor: Actor, client: ClientInfo): Promise<CatalogChoice[]> {
    return this.admin.run(actor, client, 'resource_admin.VIEW', (tx) => this.choicesOf(tx, 'resources'));
  }

  /** Every resource, and every active action, for the filter and the form of the permissions screen. */
  permissionChoices(actor: Actor, client: ClientInfo): Promise<{ resources: CatalogChoice[]; actions: CatalogChoice[] }> {
    return this.admin.run(actor, client, 'resource_action_mapping_admin.VIEW', async (tx) => ({
      resources: await this.choicesOf(tx, 'resources'),
      actions: await this.choicesOf(tx, 'actions'),
    }));
  }

  private async choicesOf(tx: Tx, of: 'resources' | 'actions'): Promise<CatalogChoice[]> {
    const { rows } = await tx.execute<CatalogChoice>(
      of === 'resources'
        ? sql`SELECT resource_id::int AS id, resource_code AS code, resource_name AS name, is_system AS system
                FROM master.resources ORDER BY resource_name, resource_id`
        : sql`SELECT action_id::int AS id, action_code AS code, action_name AS name, is_system AS system
                FROM master.actions WHERE is_active ORDER BY action_name, action_id`,
    );
    return rows;
  }

  createResource(
    actor: Actor,
    client: ClientInfo,
    dto: CreateResourceDto,
  ): Promise<{ id: number }> {
    return this.admin.run(
      actor,
      client,
      'resource_admin.CREATE',
      async (tx) => {
        const { rows } = await tx.execute<{ id: number }>(sql`
        INSERT INTO master.resources (resource_code, resource_name, description)
        VALUES (${dto.code}, ${dto.name}, ${dto.description ?? null})
        ON CONFLICT (resource_code) DO NOTHING RETURNING resource_id::int AS id`);
        if (!rows[0]) {
          throw new ConflictException(
            'A resource with this code already exists',
          );
        }
        await this.admin.record(tx, actor, client, 'RESOURCE_CREATED', {
          resourceId: rows[0].id,
          code: dto.code,
        });
        return rows[0];
      },
    );
  }

  updateResource(
    actor: Actor,
    client: ClientInfo,
    id: number,
    dto: ResourceDto,
  ): Promise<void> {
    return this.admin.run(
      actor,
      client,
      'resource_admin.UPDATE',
      async (tx) => {
        const { rows } = await tx.execute<{ system: boolean }>(
          sql`SELECT is_system AS system FROM master.resources WHERE resource_id = ${id} FOR UPDATE`,
        );
        if (!rows[0]) {
          throw new NotFoundException('Resource not found');
        }
        if (rows[0].system && !dto.active) {
          throw new ConflictException(
            'A screen of the portal cannot be made inactive',
          );
        }
        await tx.execute(sql`
        UPDATE master.resources
           SET resource_name = ${dto.name}, description = ${dto.description ?? null}, is_active = ${dto.active}
         WHERE resource_id = ${id}`);
        await this.admin.record(tx, actor, client, 'RESOURCE_UPDATED', {
          resourceId: id,
          active: dto.active,
        });
      },
    );
  }

  /** The database would take the permissions, the role ticks and the policies with it, so only an empty resource can go. */
  removeResource(actor: Actor, client: ClientInfo, id: number): Promise<void> {
    return this.admin.run(
      actor,
      client,
      'resource_admin.DELETE',
      async (tx) => {
        const { rows } = await tx.execute<{
          permissions: boolean;
          system: boolean;
        }>(sql`
        SELECT EXISTS (SELECT 1 FROM master.resource_action_mapping WHERE resource_id = r.resource_id) AS permissions,
               r.is_system AS system
          FROM master.resources r WHERE r.resource_id = ${id} FOR UPDATE`);
        if (!rows[0]) {
          throw new NotFoundException('Resource not found');
        }
        if (rows[0].system) {
          throw new ConflictException(
            'A screen of the portal cannot be deleted',
          );
        }
        if (rows[0].permissions) {
          throw new ConflictException(
            'This resource has permissions. Delete them first, or make it inactive',
          );
        }
        await tx.execute(
          sql`DELETE FROM master.resources WHERE resource_id = ${id}`,
        );
        await this.admin.record(tx, actor, client, 'RESOURCE_DELETED', {
          resourceId: id,
        });
      },
    );
  }

  /** One page of the permissions, newest first: of one resource, and holding the words in the code, description, resource or action. */
  permissions(actor: Actor, client: ClientInfo, q: PermissionListQuery): Promise<Page<Permission>> {
    return this.admin.run(actor, client, 'resource_action_mapping_admin.VIEW', (tx) =>
      paged<Permission>(
        tx,
        sql`SELECT m.resource_action_mapping_id::int AS id, m.mapping_code AS code, m.description,
               r.resource_id::int AS "resourceId", r.resource_code AS resource, a.action_code AS action, m.is_active AS active,
               r.is_system AS system,
               (SELECT count(*)::int FROM master.role_resource_mapping rm WHERE rm.resource_action_mapping_id = m.resource_action_mapping_id) AS roles,
               (SELECT count(*)::int FROM master.policies p WHERE p.resource_action_mapping_id = m.resource_action_mapping_id) AS policies`,
        sql`FROM master.resource_action_mapping m
          JOIN master.resources r ON r.resource_id = m.resource_id
          JOIN master.actions a ON a.action_id = m.action_id
         WHERE ${q.resourceId === undefined ? sql`TRUE` : sql`m.resource_id = ${q.resourceId}`}
           AND ${matches(q.q, sql`m.mapping_code`, sql`m.description`, sql`r.resource_code`, sql`a.action_code`)}`,
        sql`m.resource_action_mapping_id DESC`,
        q,
      ),
    );
  }

  createPermission(
    actor: Actor,
    client: ClientInfo,
    dto: CreatePermissionDto,
  ): Promise<{ id: number }> {
    return this.admin.run(
      actor,
      client,
      'resource_action_mapping_admin.CREATE',
      async (tx) => {
        const { rows } = await tx.execute<{ id: number }>(sql`
        INSERT INTO master.resource_action_mapping (resource_id, action_id, mapping_code, description, is_active)
        SELECT r.resource_id, a.action_id, r.resource_code || '.' || a.action_code,
               ${dto.description ?? null}::text, ${dto.active}::boolean
          FROM master.resources r, master.actions a
         WHERE r.resource_id = ${dto.resourceId} AND a.action_id = ${dto.actionId} AND a.is_active
        ON CONFLICT (resource_id, action_id) DO NOTHING RETURNING resource_action_mapping_id::int AS id`);
        if (!rows[0]) {
          throw new ConflictException(
            'This resource already has this action, or the action is not active',
          );
        }
        await this.admin.record(tx, actor, client, 'PERMISSION_CREATED', {
          permissionId: rows[0].id,
        });
        return rows[0];
      },
    );
  }

  updatePermission(
    actor: Actor,
    client: ClientInfo,
    id: number,
    dto: PermissionDto,
  ): Promise<void> {
    return this.admin.run(
      actor,
      client,
      'resource_action_mapping_admin.UPDATE',
      async (tx) => {
        const { rows } = await tx.execute<{ system: boolean }>(sql`
        SELECT r.is_system AS system FROM master.resource_action_mapping m
          JOIN master.resources r ON r.resource_id = m.resource_id
         WHERE m.resource_action_mapping_id = ${id} FOR UPDATE OF m`);
        if (!rows[0]) {
          throw new NotFoundException('Permission not found');
        }
        if (rows[0].system && !dto.active) {
          throw new ConflictException(
            'An action of a screen of the portal cannot be made inactive',
          );
        }
        await tx.execute(sql`
        UPDATE master.resource_action_mapping
           SET description = ${dto.description ?? null}, is_active = ${dto.active}
         WHERE resource_action_mapping_id = ${id}`);
        await this.admin.record(tx, actor, client, 'PERMISSION_UPDATED', {
          permissionId: id,
          active: dto.active,
        });
      },
    );
  }

  /** The database would take the role ticks and the policies with it, so only an unused permission can go. */
  removePermission(
    actor: Actor,
    client: ClientInfo,
    id: number,
  ): Promise<void> {
    return this.admin.run(
      actor,
      client,
      'resource_action_mapping_admin.DELETE',
      async (tx) => {
        const { rows } = await tx.execute<{ used: boolean; system: boolean }>(sql`
        SELECT (EXISTS (SELECT 1 FROM master.role_resource_mapping WHERE resource_action_mapping_id = m.resource_action_mapping_id)
             OR EXISTS (SELECT 1 FROM master.policies WHERE resource_action_mapping_id = m.resource_action_mapping_id)) AS used,
               r.is_system AS system
          FROM master.resource_action_mapping m JOIN master.resources r ON r.resource_id = m.resource_id
         WHERE m.resource_action_mapping_id = ${id} FOR UPDATE OF m`);
        if (!rows[0]) {
          throw new NotFoundException('Permission not found');
        }
        if (rows[0].system) {
          throw new ConflictException(
            'An action of a screen of the portal cannot be deleted',
          );
        }
        if (rows[0].used) {
          throw new ConflictException(
            'A role or a policy uses this permission. Make it inactive instead',
          );
        }
        await tx.execute(
          sql`DELETE FROM master.resource_action_mapping WHERE resource_action_mapping_id = ${id}`,
        );
        await this.admin.record(tx, actor, client, 'PERMISSION_DELETED', {
          permissionId: id,
        });
      },
    );
  }

  private async lockAction(tx: Tx, id: number): Promise<{ system: boolean }> {
    const { rows } = await tx.execute<{ system: boolean }>(
      sql`SELECT is_system AS system FROM master.actions WHERE action_id = ${id} FOR UPDATE`,
    );
    if (!rows[0]) {
      throw new NotFoundException('Action not found');
    }
    return rows[0];
  }
}
