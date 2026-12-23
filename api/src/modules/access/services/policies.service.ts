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
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import { type Page, matches, paged } from '../../users/list-page.js';
import {
  HierarchyService,
  type NodeEntry,
} from '../../hierarchy/services/hierarchy.service.js';
import type { CreatePolicyDto, PolicyListQuery, PolicyVersionDto } from '../dto/policy.dto.js';

export type PolicyVersion = {
  id: number;
  no: number;
  status: 'ACTIVE' | 'RETIRED';
  condition: Record<string, unknown>;
  obligations: { mask_columns?: string[]; max_rows?: number };
  author: string;
  reason: string;
};

export type Policy = {
  id: number;
  code: string;
  name: string;
  description: string | null;
  effect: 'DENY' | 'REQUIRE';
  permission: string | null;
  roleName: string | null;
  userName: string | null;
  nodeName: string | null;
  /** Newest first. */
  versions: PolicyVersion[];
};

export type AttributeType = 'text' | 'number' | 'boolean' | 'any';

/** What a rule can look at besides the record itself, and how its value is written. The database holds the same list (master.policy_attr_allowed). */
const ATTRIBUTES: { key: string; type: AttributeType }[] = [
  { key: 'subject.user_id', type: 'number' },
  { key: 'subject.designation', type: 'text' },
  { key: 'subject.status', type: 'text' },
  { key: 'subject.role_code', type: 'text' },
  { key: 'node.module_cd', type: 'text' },
  { key: 'node.node_type', type: 'text' },
  { key: 'node.fin_year', type: 'any' },
  { key: 'node.status', type: 'text' },
  { key: 'env.hour_of_day', type: 'number' },
  { key: 'env.trusted_network', type: 'boolean' },
];

export type PolicyOptions = {
  attributes: typeof ATTRIBUTES;
  /** Active permissions, each with the record columns a rule about it may read (resource.<column>). */
  permissions: { code: string; attributes: string[] }[];
  roles: { id: number; name: string }[];
  users: { id: number; name: string; username: string }[];
  nodes: NodeEntry[];
};

const LEVEL_COLUMNS = [1, 2, 3, 4, 5, 6, 7].map((n) => `lvl${n}`);
/** The name of the node a policy is limited to. A policy keeps the code only, so every level is looked at. */
const NODE_NAME =
  sql.raw(`(SELECT CASE p.node_cd ${LEVEL_COLUMNS.map((c) => `WHEN h.${c}_cd THEN h.${c}_value`).join(' ')} ELSE h.leaf_value END
                              FROM master.proj_hier h
                             WHERE p.node_cd IN (${LEVEL_COLUMNS.map((c) => `h.${c}_cd`).join(', ')}, h.leaf_cd) LIMIT 1)`);
const NODE_EXISTS = (cd: number) =>
  sql`EXISTS (SELECT 1 FROM master.proj_hier h WHERE ${cd} IN (${sql.raw(LEVEL_COLUMNS.map((c) => `h.${c}_cd`).join(', '))}, h.leaf_cd))`;

/** The Postgres error code of a failed statement; Drizzle wraps driver errors, so it may be on the cause. */
const pgCode = (error: unknown): string | undefined =>
  [error, (error as { cause?: unknown })?.cause]
    .map((e) => (e as { code?: string } | null)?.code)
    .find(Boolean);

/**
 * Policies (master.policies) are extra rules that can only take access away, on top of what the role allows. The rule
 * of a policy lives in versions (master.policy_versions) that are never changed: a change is a new version, which is the
 * rule in force as soon as it is saved, and the one before it is retired. A policy with no active version refuses nothing.
 */
@Injectable()
export class PoliciesService {
  constructor(
    private readonly admin: AdminTransaction,
    private readonly hierarchy: HierarchyService,
  ) {}

  /**
   * One page of the policies, newest first: one policy, or those whose code, name, description, permission, role or user
   * hold the words.
   */
  list(actor: Actor, client: ClientInfo, q: PolicyListQuery): Promise<Page<Policy>> {
    return this.admin.run(actor, client, 'policy_admin.VIEW', (tx) =>
      paged<Policy>(
        tx,
        sql`SELECT p.policy_id::int AS id, p.policy_code AS code, p.name, p.description, p.effect, m.mapping_code AS permission,
               r.role_name AS "roleName", u.full_name AS "userName", ${NODE_NAME} AS "nodeName",
               COALESCE((SELECT jsonb_agg(jsonb_build_object(
                           'id', pv.version_id, 'no', pv.version_no, 'status', pv.status, 'condition', pv.condition, 'obligations', pv.obligations,
                           'author', au.full_name, 'reason', pv.change_reason)
                           ORDER BY pv.version_no DESC)
                           FROM master.policy_versions pv
                           JOIN auth.users au ON au.user_id = pv.authored_by
                          WHERE pv.policy_id = p.policy_id), '[]'::jsonb) AS versions`,
        sql`FROM master.policies p
          LEFT JOIN master.resource_action_mapping m ON m.resource_action_mapping_id = p.resource_action_mapping_id
          LEFT JOIN master.roles r ON r.role_id = p.role_id
          LEFT JOIN auth.users u ON u.user_id = p.target_user_id
         WHERE ${q.id === undefined ? sql`TRUE` : sql`p.policy_id = ${q.id}`}
           AND ${matches(q.q, sql`p.policy_code`, sql`p.name`, sql`p.description`, sql`m.mapping_code`, sql`r.role_name`, sql`u.full_name`)}`,
        sql`p.policy_id DESC`,
        q,
      ),
    );
  }

  /** What the forms offer. */
  options(actor: Actor, client: ClientInfo): Promise<PolicyOptions> {
    return this.admin.run(
      actor,
      client,
      'policy_admin.VIEW',
      async (tx) => {
        const permissions = await tx.execute<
          PolicyOptions['permissions'][number]
        >(sql`
        SELECT m.mapping_code AS code,
               COALESCE((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(re.attr_columns) k), '{}') AS attributes
          FROM master.resource_action_mapping m
          JOIN master.resources re ON re.resource_id = m.resource_id AND re.is_active
          JOIN master.actions a ON a.action_id = m.action_id AND a.is_active
         WHERE m.is_active ORDER BY m.mapping_code`);
        const roles = await tx.execute<PolicyOptions['roles'][number]>(
          sql`SELECT role_id::int AS id, role_name AS name FROM master.roles WHERE is_active ORDER BY role_name, role_id`,
        );
        const users = await tx.execute<PolicyOptions['users'][number]>(sql`
        SELECT user_id::int AS id, full_name AS name, username FROM auth.users
         WHERE status IN ('ACTIVE','PENDING') AND ${coversUser(sql`user_id`)} ORDER BY full_name, user_id`);
        return {
          attributes: ATTRIBUTES,
          permissions: permissions.rows,
          roles: roles.rows,
          users: users.rows,
          nodes: await this.hierarchy.inArea(
            tx,
            await this.hierarchy.nodes(tx),
          ),
        };
      },
    );
  }

  create(
    actor: Actor,
    client: ClientInfo,
    dto: CreatePolicyDto,
  ): Promise<{ id: number }> {
    if (!dto.permission && !dto.roleId && !dto.userId && !dto.nodeCd) {
      throw new BadRequestException(
        'Choose at least a permission, a role, a user or a place. A rule for everyone and everything can lock every user out',
      );
    }
    return this.admin.run(
      actor,
      client,
      'policy_admin.CREATE',
      async (tx) => {
        const { rows: found } = await tx.execute<{
          permissionId: number | null;
          roleOk: boolean;
          userOk: boolean;
          nodeOk: boolean;
        }>(sql`
        SELECT (SELECT resource_action_mapping_id::int FROM master.resource_action_mapping WHERE mapping_code = ${dto.permission ?? null}) AS "permissionId",
               ${dto.roleId === undefined ? sql`TRUE` : sql`EXISTS (SELECT 1 FROM master.roles WHERE role_id = ${dto.roleId})`} AS "roleOk",
               ${dto.userId === undefined ? sql`TRUE` : sql`EXISTS (SELECT 1 FROM auth.users WHERE user_id = ${dto.userId})`} AS "userOk",
               ${dto.nodeCd === undefined ? sql`TRUE` : NODE_EXISTS(dto.nodeCd)} AS "nodeOk"`);
        const { permissionId, roleOk, userOk, nodeOk } = found[0]!;
        if (dto.permission && permissionId === null) {
          throw new NotFoundException('Permission not found');
        }
        if (!roleOk) {
          throw new NotFoundException('Role not found');
        }
        if (!userOk) {
          throw new NotFoundException('User not found');
        }
        if (!nodeOk) {
          throw new NotFoundException('Place not found');
        }
        const { rows } = await tx.execute<{ id: number }>(sql`
        INSERT INTO master.policies (policy_code, name, description, effect, resource_action_mapping_id, role_id, target_user_id, node_cd)
        VALUES (${dto.code}, ${dto.name}, ${dto.description ?? null}, ${dto.effect}::master.effect, ${permissionId}, ${dto.roleId ?? null},
                ${dto.userId ?? null}, ${dto.nodeCd ?? null})
        ON CONFLICT (policy_code) DO NOTHING RETURNING policy_id::int AS id`);
        if (!rows[0]) {
          throw new ConflictException('A policy with this code already exists');
        }
        await this.admin.record(tx, actor, client, 'POLICY_CREATED', {
          policyId: rows[0].id,
          code: dto.code,
        });
        return rows[0];
      },
    );
  }

  /**
   * Saves the rule as the next version of the policy, and it is in force at once: the version before it is retired. The
   * database checks the rule: its shape, and that every attribute it names is one this policy may read.
   */
  addVersion(
    actor: Actor,
    client: ClientInfo,
    policyId: number,
    dto: PolicyVersionDto,
  ): Promise<{ id: number; no: number }> {
    const obligations = {
      ...(dto.maskColumns.length > 0 ? { mask_columns: dto.maskColumns } : {}),
      ...(dto.maxRows === undefined ? {} : { max_rows: dto.maxRows }),
    };
    return this.admin.run(
      actor,
      client,
      'policy_admin.CREATE',
      async (tx) => {
        const { rows: policy } = await tx.execute(
          sql`SELECT 1 FROM master.policies WHERE policy_id = ${policyId} FOR UPDATE`,
        );
        if (!policy[0]) {
          throw new NotFoundException('Policy not found');
        }
        try {
          await tx.execute(sql`
          UPDATE master.policy_versions SET status = 'RETIRED', retired_at = now() WHERE policy_id = ${policyId} AND status = 'ACTIVE'`);
          const { rows } = await tx.execute<{ id: number; no: number }>(sql`
          INSERT INTO master.policy_versions (policy_id, version_no, condition, obligations, content_hash, authored_by, change_reason, activated_at)
          SELECT ${policyId}::bigint, COALESCE(max(version_no), 0) + 1, ${JSON.stringify(dto.condition)}::jsonb, ${JSON.stringify(obligations)}::jsonb,
                 ''::bytea, ${actor.userId}::bigint, ${dto.reason}::text, now()
            FROM master.policy_versions WHERE policy_id = ${policyId}
          RETURNING version_id::int AS id, version_no AS no`);
          await tx.execute(
            sql`UPDATE master.policies SET current_version_id = ${rows[0]!.id} WHERE policy_id = ${policyId}`,
          );
          await this.admin.record(
            tx,
            actor,
            client,
            'POLICY_VERSION_ACTIVATED',
            {
              policyId,
              versionId: rows[0]!.id,
            },
          );
          return rows[0]!;
        } catch (error) {
          if (pgCode(error) === '23514') {
            throw new BadRequestException(
              'The rule is not valid. Check every condition',
            );
          }
          if (pgCode(error) === 'P0001') {
            throw new BadRequestException(
              'The rule uses an attribute this policy cannot read',
            );
          }
          throw error;
        }
      },
    );
  }

  /** Switches the policy off: with no active version it refuses nothing. The version stays as history. */
  retire(
    actor: Actor,
    client: ClientInfo,
    versionId: number,
    reason: string,
  ): Promise<void> {
    return this.admin.run(
      actor,
      client,
      'policy_admin.UPDATE',
      async (tx) => {
        const { rows } = await tx.execute<{ policyId: number }>(sql`
        UPDATE master.policy_versions SET status = 'RETIRED', retired_at = now()
         WHERE version_id = ${versionId} AND status = 'ACTIVE' RETURNING policy_id::int AS "policyId"`);
        if (!rows[0]) {
          throw new NotFoundException('Active version not found');
        }
        await this.admin.record(tx, actor, client, 'POLICY_SWITCHED_OFF', {
          policyId: rows[0].policyId,
          versionId,
          reason,
        });
      },
    );
  }
}
