import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DB, type Database } from '../../../db/db.module.js';
import type { Tx } from './auth-audit.service.js';

export interface Decision {
  allowed: boolean;
  /** OK, RBAC (no role grants it here), POLICY (an ABAC policy refused), NO_CONTEXT. */
  reason: string;
  policyCode: string | null;
  /** What the policies that applied ask for, for example { mask_columns: ['mobile'], max_rows: 1000 }. */
  obligations: Record<string, unknown>;
}

/** Permission checks. The decision itself is made by the database (master.rbac_allows), never by this code. */
@Injectable()
export class AccessService {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** The mapping codes (for example "user_admin.VIEW") the role of an assignment carries, while the assignment is in force and the role active, as master.rbac_allows decides. The screens use them to hide what is not allowed. */
  async permissions(assignmentId: number): Promise<string[]> {
    const { rows } = await this.db.execute<{ code: string }>(sql`
      SELECT m.mapping_code AS code
        FROM master.role_assignments ra
        JOIN master.roles r ON r.role_id = ra.role_id AND r.is_active
        JOIN master.role_resource_mapping rm ON rm.role_id = ra.role_id
        JOIN master.resource_action_mapping m ON m.resource_action_mapping_id = rm.resource_action_mapping_id
        JOIN master.resources re ON re.resource_id = m.resource_id AND re.is_active
        JOIN master.actions ac ON ac.action_id = m.action_id AND ac.is_active
       WHERE ra.assignment_id = ${assignmentId} AND ra.valid_during @> now() AND m.is_active
       ORDER BY 1`);
    return rows.map((row) => row.code);
  }

  /**
   * The full decision (RBAC in scope, then the ABAC policies) for the session the transaction was opened for with
   * master.begin_request. `resource` are the attributes of the thing acted on, `trustedNetwork` what the API knows about
   * the caller's address. Anything but an explicit allow is a refusal.
   */
  async decide(
    tx: Pick<Tx, 'execute'>,
    mappingCode: string,
    /** The place the action is about; null for administration, which is decided by the role alone. */
    nodeCd: number | null,
    resource: Record<string, unknown> = {},
    trustedNetwork = false,
  ): Promise<Decision> {
    const { rows } =
      await tx.execute<DecisionRow>(sql`SELECT * FROM master.authorize(${mappingCode}, ${nodeCd}, ${JSON.stringify(resource)}::jsonb,
                                          ${JSON.stringify({ trusted_network: trustedNetwork })}::jsonb)`);
    return toDecision(rows[0]);
  }

  /**
   * The same decision for many things at once, in one call to the database (a screen over hundreds of files asks once,
   * not once per file). Each thing has a key of the caller's choosing; the answer maps every key to its decision.
   */
  async decideEach<K extends number>(
    tx: Pick<Tx, 'execute'>,
    mappingCode: string,
    things: { key: K; nodeCd: number; resource: Record<string, unknown> }[],
    trustedNetwork = false,
  ): Promise<Map<K, Decision>> {
    if (things.length === 0) return new Map();
    const { rows } = await tx.execute<DecisionRow & { key: K }>(sql`
      SELECT x.key, a.*
        FROM jsonb_to_recordset(${JSON.stringify(things)}::jsonb) AS x(key bigint, "nodeCd" integer, resource jsonb)
       CROSS JOIN LATERAL master.authorize(${mappingCode}, x."nodeCd", x.resource,
                                           ${JSON.stringify({ trusted_network: trustedNetwork })}::jsonb) a`);
    return new Map(rows.map((row) => [Number(row.key) as K, toDecision(row)]));
  }
}

type DecisionRow = {
  allowed: boolean | null;
  reason: string | null;
  policy_code: string | null;
  obligations: Record<string, unknown> | null;
};

/** Anything but an explicit allow is a refusal. */
const toDecision = (row: DecisionRow | undefined): Decision => ({
  allowed: row?.allowed === true,
  reason: row?.reason ?? 'NO_DECISION',
  policyCode: row?.policy_code ?? null,
  obligations: row?.obligations ?? {},
});
