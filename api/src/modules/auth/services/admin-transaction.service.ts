import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type SQL, sql } from 'drizzle-orm';
import { accessChanged } from '../../../common/utils/access-changed.js';
import { trustedNetworks } from '../../../common/utils/trusted-network.js';
import type { Env } from '../../../config/env.js';
import { AccessService, type Decision } from './access.service.js';
import { AuthAudit, type Tx } from './auth-audit.service.js';
import type { ClientInfo } from '../decorators/client-info.js';

export interface Actor {
  userId: number;
  sessionId: string;
}

export type Permission =
  | `${'user_admin' | 'hierarchy_admin'}.${'VIEW' | 'CREATE' | 'UPDATE'}`
  | `${'field_admin' | 'code_value_admin' | 'role_admin' | 'action_admin' | 'resource_admin' | 'resource_action_mapping_admin'}.${'VIEW' | 'CREATE' | 'UPDATE' | 'DELETE'}`
  | `policy_admin.${'VIEW' | 'CREATE' | 'UPDATE'}`
  | `role_assignment.${'VIEW' | 'CREATE' | 'UPDATE'}`
  | `data_assignment.${'VIEW' | 'CREATE' | 'DELETE'}`
  | 'access_review.VIEW'
  | 'gis_basemap.UPDATE'
  | 'portal_branding.UPDATE';

/** Settings of the whole system: only someone placed at the top of the hierarchy may change them. Reading is open to the permission. */
const GLOBAL_SETTING =
  /^(role_admin|action_admin|resource_admin|resource_action_mapping_admin|policy_admin|field_admin|code_value_admin|hierarchy_admin|portal_branding)\.(CREATE|UPDATE|DELETE)$/;

/** A unique rule (23505) or an exclusion rule (23P01, e.g. one live assignment of a role) that a change broke. Drizzle wraps driver errors, so the Postgres code may be on the error or on its cause. */
export const isUniqueViolation = (error: unknown): boolean =>
  [error, (error as { cause?: unknown })?.cause].some((e) =>
    ['23505', '23P01'].includes((e as { code?: string } | null)?.code ?? ''),
  );

/** The field a unique rule of a user guards, said in plain words; any other rule keeps the general message. */
const UNIQUE_MESSAGE: Record<string, string> = {
  users_username_key: 'That username is already in use',
  users_email_key: 'That email is already in use',
  users_employee_code_key: 'That employee code is already in use',
  uq_users_active_mobile:
    'That mobile number is already used by another active user',
};

export const uniqueMessage = (error: unknown): string => {
  const constraint = [error, (error as { cause?: unknown })?.cause]
    .map((e) => (e as { constraint?: string } | null)?.constraint)
    .find(Boolean);
  return (
    (constraint && UNIQUE_MESSAGE[constraint]) || 'That value is already in use'
  );
};

/** A refusal of the administration (outside the area, above one's own role ...): answered 403 and audited as ADMIN_DENIED with the reason. */
class AdminRefusal extends ForbiddenException {
  constructor(
    readonly reason: 'GLOBAL' | 'AREA' | 'CEILING',
    message: string,
  ) {
    super(message);
  }
}

/** The roles that can administer: every action, or any permission of an administration screen, of giving roles or of placing people. */
const ADMINISTERS = sql`(r.all_actions OR EXISTS (
  SELECT 1 FROM master.role_resource_mapping rm
    JOIN master.resource_action_mapping m ON m.resource_action_mapping_id = rm.resource_action_mapping_id AND m.is_active
    JOIN master.resources re ON re.resource_id = m.resource_id
   WHERE rm.role_id = r.role_id AND (right(re.resource_code, 6) = '_admin' OR re.resource_code IN ('role_assignment', 'data_assignment'))))`;

/** What every administration call needs: the database's permission decision, the work, and its audit rows, in one transaction. */
@Injectable()
export class AdminTransaction {
  constructor(
    private readonly access: AccessService,
    private readonly audit: AuthAudit,
    config: ConfigService<Env, true>,
  ) {
    this.trusted = trustedNetworks(
      config.get('TRUSTED_NETWORKS', { infer: true }),
    );
  }

  private readonly trusted: (ip: string | undefined) => boolean;

  /** The database decides whether the permission holds (at the administration root node). A refusal is audited after the rollback. */
  async run<T>(
    actor: Actor,
    client: ClientInfo,
    permission: Permission,
    work: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    let refusal: Decision | undefined;
    try {
      const done = await this.audit.transaction(
        client,
        actor.userId,
        async (tx) => {
          await tx.execute(
            sql`SELECT master.begin_request(${actor.sessionId}::uuid, ${client.requestId}::uuid)`,
          );
          // RBAC and the ABAC policies, decided by the database. Administration is not about a place: the role decides.
          const decision = await this.access.decide(
            tx,
            permission,
            null,
            {},
            this.trusted(client.ip),
          );
          if (!decision.allowed) {
            refusal = decision;
            throw new ForbiddenException(
              'You do not have permission to do this',
            );
          }
          if (
            GLOBAL_SETTING.test(permission) &&
            !(await this.is(tx, 'admin_is_global()'))
          ) {
            throw new AdminRefusal(
              'GLOBAL',
              'Only someone placed at the top of the hierarchy can change this',
            );
          }
          return work(tx);
        },
      );
      if (!permission.endsWith('.VIEW')) {
        accessChanged.emit('changed'); // after the commit: what was remembered about a decision is dropped
      }
      return done;
    } catch (error) {
      const reason =
        refusal?.reason ??
        (error instanceof AdminRefusal ? error.reason : undefined);
      if (reason) {
        await this.audit.record(client, 'ADMIN_DENIED', 'DENIED', {
          category: 'ADMIN',
          userId: actor.userId,
          sessionId: actor.sessionId,
          detail: {
            permission,
            reason,
            policy: refusal?.policyCode ?? null,
          },
        });
      }
      if (isUniqueViolation(error)) {
        throw new ConflictException(uniqueMessage(error));
      }
      throw error;
    }
  }

  private async is(tx: Tx, call: string): Promise<boolean> {
    const { rows } = await tx.execute<{ ok: boolean }>(
      sql`SELECT ${sql.raw(`master.${call}`)} AS ok`,
    );
    return rows[0]?.ok === true;
  }

  /** The person must work at a place that covers every place of the user. A user placed nowhere can be managed by anyone who may. */
  async assertCoversUser(tx: Tx, userId: number): Promise<void> {
    const { rows } = await tx.execute<{ ok: boolean }>(
      sql`SELECT master.admin_covers_user(${userId}) AS ok`,
    );
    if (rows[0]?.ok !== true) {
      throw new AdminRefusal('AREA', 'This user works outside your area');
    }
  }

  async assertCoversNode(tx: Tx, nodeCd: number): Promise<void> {
    const { rows } = await tx.execute<{ ok: boolean }>(
      sql`SELECT master.admin_covers_node(${nodeCd}) AS ok`,
    );
    if (rows[0]?.ok !== true) {
      throw new AdminRefusal('AREA', 'This place is outside your area');
    }
  }

  /**
   * Nobody gives more than they have: every permission of the role must be one the role of the person's session carries,
   * and a role with every action (the owner role) only comes from someone who has every action and works at the top.
   */
  async assertRoleWithin(tx: Tx, actor: Actor, roleId: number): Promise<void> {
    const { rows } = await tx.execute<{ ok: boolean }>(
      sql`SELECT ${this.within(actor, sql`SELECT ${roleId}::bigint AS role_id`)} AS ok`,
    );
    if (rows[0]?.ok !== true) {
      throw new AdminRefusal(
        'CEILING',
        'This role allows more than your own role does. Ask an administrator with a wider role',
      );
    }
  }

  /**
   * Nobody takes over a stronger account (its mobile for the OTP, its password, its status): every role the user holds
   * now must be within the person's own role. A user placed nowhere is in every area (admin_covers_user), so one who can
   * administer is left to someone who works at the top.
   */
  async assertUserWithin(tx: Tx, actor: Actor, userId: number): Promise<void> {
    const held = sql`SELECT ra.role_id FROM master.role_assignments ra WHERE ra.user_id = ${userId} AND ra.valid_during @> now()`;
    const { rows } = await tx.execute<{ ok: boolean }>(sql`
      SELECT ${this.within(actor, held)}
         AND (master.admin_is_global()
              OR EXISTS (SELECT 1 FROM master.places_in_force(${userId}))
              OR NOT EXISTS (SELECT 1 FROM master.roles r WHERE r.role_id IN (${held}) AND ${ADMINISTERS})) AS ok`);
    if (rows[0]?.ok !== true) {
      throw new AdminRefusal(
        'CEILING',
        'This user has more access than you. Ask an administrator with a wider role',
      );
    }
  }

  /** True when every role of the list is within the role of the person's session (fails closed without one). */
  private within(actor: Actor, roles: SQL): SQL {
    return sql`(WITH mine AS (
        SELECT r.role_id, r.all_actions FROM auth.sessions se
          JOIN master.role_assignments ra ON ra.assignment_id = se.assignment_id AND ra.user_id = se.user_id AND ra.valid_during @> now()
          JOIN master.roles r ON r.role_id = ra.role_id AND r.is_active
         WHERE se.session_id = ${actor.sessionId}::uuid AND se.user_id = ${actor.userId})
      SELECT NOT EXISTS (
        SELECT 1 FROM master.roles g WHERE g.role_id IN (${roles})
           AND ((g.all_actions AND NOT (EXISTS (SELECT 1 FROM mine WHERE mine.all_actions) AND master.admin_is_global()))
                OR EXISTS (SELECT 1 FROM master.role_resource_mapping rm
                             JOIN master.resource_action_mapping m ON m.resource_action_mapping_id = rm.resource_action_mapping_id AND m.is_active
                            WHERE rm.role_id = g.role_id
                              AND NOT EXISTS (SELECT 1 FROM mine WHERE mine.all_actions OR EXISTS (
                                    SELECT 1 FROM master.role_resource_mapping h
                                     WHERE h.role_id = mine.role_id AND h.resource_action_mapping_id = rm.resource_action_mapping_id)))))
         AND EXISTS (SELECT 1 FROM mine))`;
  }

  /**
   * An administrator is an active user who holds an active role with every action and works at the top. The last one
   * stays: neither the user (their account or place) nor that assignment (their role) can go. Every such check takes
   * one lock first, so two people removing each other cannot both see the other still there.
   */
  async assertNotLastAdministrator(
    tx: Tx,
    removed: { userId: number } | { assignmentId: number },
  ): Promise<void> {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('admin-set'))`);
    const goes =
      'userId' in removed
        ? sql`user_id = ${removed.userId}`
        : sql`assignment_id = ${removed.assignmentId}`;
    const { rows } = await tx.execute<{ last: boolean }>(sql`
      WITH admins AS (
        SELECT ra.user_id, ra.assignment_id FROM master.role_assignments ra
          JOIN master.roles r ON r.role_id = ra.role_id AND r.all_actions AND r.is_active
          JOIN auth.users u ON u.user_id = ra.user_id AND u.status = 'ACTIVE'
         WHERE ra.valid_during @> now()
           AND EXISTS (SELECT 1 FROM master.data_assignment da
                        WHERE da.user_id = ra.user_id AND da.node_level = 1 AND da.status = 'ACTIVE'
                          AND da.valid_from <= now() AND da.valid_upto > now()))
      SELECT EXISTS (SELECT 1 FROM admins WHERE ${goes}) AND NOT EXISTS (SELECT 1 FROM admins WHERE NOT (${goes})) AS last`);
    if (rows[0]?.last === true) {
      throw new ConflictException(
        'This is the last administrator. Keep their account and their place active',
      );
    }
  }

  record(
    tx: Tx,
    actor: Actor,
    client: ClientInfo,
    event: string,
    detail: object,
  ): Promise<void> {
    return this.audit.record(
      client,
      event,
      'SUCCESS',
      {
        category: 'ADMIN',
        userId: actor.userId,
        sessionId: actor.sessionId,
        detail,
      },
      tx,
    );
  }
}
