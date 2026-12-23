import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { sql } from 'drizzle-orm';
import {
  AccessService,
  type Decision,
} from '../../auth/services/access.service.js';
import type { Actor } from '../../auth/services/admin-transaction.service.js';
import type { Tx } from '../../auth/services/auth-audit.service.js';
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import {
  type AuditCategory,
  type AuditOutcome,
  writeEvent,
} from '../../auth/utils/audit-event.js';
import { trustedNetworks } from '../../../common/utils/trusted-network.js';
import type { Env } from '../../../config/env.js';
import { APP_DB, type Database } from '../../../db/db.module.js';

export type GisPermission =
  | 'gis_file.VIEW'
  | 'gis_file.CREATE'
  | 'gis_file.UPDATE'
  | 'gis_file.DELETE'
  | 'gis_file.EXPORT'
  | 'gis_style.UPDATE';

/** Permissions about no place, decided by the role alone. */
export type GisAdminPermission =
  | 'gis_basemap.UPDATE'
  | `gis_village.${'VIEW' | 'CREATE' | 'UPDATE' | 'DELETE'}`;

/** Survey permissions. survey.* and survey_review_mode.* are about a place (the plot's file); the form and the log are not. */
export type SurveyPermission =
  | `survey.${'VIEW' | 'CREATE' | 'APPROVE' | 'EXPORT'}`
  | `survey_review_mode.${'VIEW' | 'UPDATE'}`
  | `survey_form.${'VIEW' | 'UPDATE'}`
  | 'survey_log.VIEW'
  | 'survey_plot.UPDATE';

type AnyPermission = GisAdminPermission | GisPermission | SurveyPermission;

/** What the access decision needs to know about a dataset: its owning node and the attributes the ABAC policies read. */
export interface DatasetAccess {
  id: number;
  nodeCd: number;
  status: string;
  sourceFormat: string | null;
  createdBy: number;
}

export interface DatasetRow extends DatasetAccess {
  name: string;
  description: string | null;
  version: number;
  fileName: string | null;
}

/** The dataset columns every access check reads, for a query that aliases gis.datasets as d. */
export const DATASET_COLUMNS = sql.raw(
  `d.dataset_id::int AS id, d.name, d.description, d.scheme_cd AS "nodeCd", d.status,
   d.version, d.source_format AS "sourceFormat", d.original_filename AS "fileName", d.created_by::int AS "createdBy"`,
);

const resourceAttributes = (dataset: Omit<DatasetAccess, 'id' | 'nodeCd'>) => ({
  status: dataset.status,
  source_format: dataset.sourceFormat,
  created_by: dataset.createdBy,
});

/** The same attributes as SQL, for a list that is filtered by the database row by row. */
export const DATASET_ATTRIBUTES_SQL = sql.raw(
  `jsonb_build_object('status', d.status, 'source_format', d.source_format, 'created_by', d.created_by)`,
);

/**
 * Access to GIS data. Every request runs in one transaction of the GIS database role, opened with the caller's verified
 * session (master.begin_request), and the database decides: RBAC in the scope of the dataset's node, then the ABAC
 * policies with the dataset's own attributes. The API never decides from what the browser claims.
 */
@Injectable()
export class GisAccess {
  private readonly trusted: (ip: string | undefined) => boolean;

  constructor(
    @Inject(APP_DB) private readonly db: Database,
    private readonly access: AccessService,
    config: ConfigService<Env, true>,
  ) {
    this.trusted = trustedNetworks(
      config.get('TRUSTED_NETWORKS', { infer: true }),
    );
  }

  /** The environment attributes of this request, as JSON for master.authorize. */
  env(client: ClientInfo): string {
    return JSON.stringify({ trusted_network: this.trusted(client.ip) });
  }

  /** One transaction with the verified request context: row changes inside it are attributed to the caller in audit.change_log. */
  tx<T>(
    actor: Actor,
    client: ClientInfo,
    work: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('audit.request_id', ${client.requestId}, true),
                                  set_config('audit.user_id', ${String(actor.userId)}, true),
                                  set_config('audit.screen', ${client.screen ?? ''}, true),
                                  master.begin_request(${actor.sessionId}::uuid, ${client.requestId}::uuid)`);
      return work(tx);
    });
  }

  decide(
    tx: Tx,
    client: ClientInfo,
    permission: GisPermission,
    dataset: Omit<DatasetAccess, 'id'>,
  ): Promise<Decision> {
    return this.access.decide(
      tx,
      permission,
      dataset.nodeCd,
      resourceAttributes(dataset),
      this.trusted(client.ip),
    );
  }

  /** decide for many datasets in one call: each dataset's decision by its key. */
  decideEach<K extends number>(
    tx: Tx,
    client: ClientInfo,
    permission: GisPermission,
    datasets: (Omit<DatasetAccess, 'id'> & { key: K })[],
  ): Promise<Map<K, Decision>> {
    return this.access.decideEach(
      tx,
      permission,
      datasets.map((dataset) => ({
        key: dataset.key,
        nodeCd: dataset.nodeCd,
        resource: resourceAttributes(dataset),
      })),
      this.trusted(client.ip),
    );
  }

  /**
   * Loads a dataset and checks a permission on it, then runs the work in the same transaction. A dataset the caller may
   * not even see answers "not found" (its existence is not revealed); one they may see but not act on answers 403, and
   * that refusal is written to the audit trail with the policy that caused it.
   */
  async forDataset<T>(
    actor: Actor,
    client: ClientInfo,
    datasetId: number,
    permission: GisPermission,
    work: (tx: Tx, dataset: DatasetRow, decision: Decision) => Promise<T>,
    options: { lock?: boolean; allowDeleted?: boolean } = {},
  ): Promise<T> {
    let refusal: { decision: Decision; dataset: DatasetRow } | undefined;
    try {
      return await this.tx(actor, client, async (tx) => {
        const { rows } = await tx.execute<DatasetRow & Record<string, unknown>>(
          sql`SELECT ${DATASET_COLUMNS} FROM gis.datasets d WHERE d.dataset_id = ${datasetId} ${options.lock ? sql`FOR UPDATE` : sql``}`,
        );
        const dataset = rows[0];
        if (
          !dataset ||
          (dataset.status === 'DELETED' && !options.allowDeleted)
        ) {
          throw new NotFoundException('GIS file not found');
        }
        let decision = await this.decide(tx, client, 'gis_file.VIEW', dataset);
        if (!decision.allowed) {
          throw new NotFoundException('GIS file not found');
        }
        if (permission !== 'gis_file.VIEW') {
          decision = await this.decide(tx, client, permission, dataset);
          if (!decision.allowed) {
            refusal = { decision, dataset };
            throw new ForbiddenException(
              await this.refusalMessage(tx, decision),
            );
          }
        }
        return work(tx, dataset, decision);
      });
    } catch (error) {
      if (refusal) {
        await this.denied(actor, client, permission, refusal.decision, {
          datasetId,
          name: refusal.dataset.name,
        });
      }
      throw error;
    }
  }

  /**
   * For work that is not about one GIS file (basemaps, villages): one transaction of the GIS role in which the permission
   * is decided by the role alone, as it is about no place. With several permissions, any one of them is enough. A
   * refusal is audited after the rollback.
   */
  async forAdmin<T>(
    actor: Actor,
    client: ClientInfo,
    permissions: AnyPermission | AnyPermission[],
    work: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    const wanted = [permissions].flat();
    let refusal: Decision | undefined;
    try {
      return await this.tx(actor, client, async (tx) => {
        let decision: Decision | undefined;
        for (const permission of wanted) {
          decision = await this.access.decide(
            tx,
            permission,
            null,
            {},
            this.trusted(client.ip),
          );
          if (decision.allowed) return work(tx);
        }
        refusal = decision!;
        throw new ForbiddenException(await this.refusalMessage(tx, refusal));
      });
    } catch (error) {
      if (refusal) {
        await this.denied(actor, client, wanted.join(' | '), refusal, {});
      }
      throw error;
    }
  }

  /** RBAC and policies for a permission at a place (a node; null = about no place), inside a transaction opened with tx(). */
  decideAt(
    tx: Tx,
    client: ClientInfo,
    permission: SurveyPermission,
    nodeCd: number | null,
  ): Promise<Decision> {
    return this.access.decide(
      tx,
      permission,
      nodeCd,
      {},
      this.trusted(client.ip),
    );
  }

  /** Words a refusal for the user: which rule stopped them, when it was a policy. */
  async refusalMessage(
    tx: Pick<Tx, 'execute'>,
    decision: Decision,
  ): Promise<string> {
    if (decision.reason !== 'POLICY' || !decision.policyCode) {
      return 'Your role does not allow this here';
    }
    const { rows } = await tx.execute<{ name: string }>(
      sql`SELECT name FROM master.policies WHERE policy_code = ${decision.policyCode}`,
    );
    return `Not allowed by the access rule "${rows[0]?.name ?? decision.policyCode}"`;
  }

  /** A refusal is evidence too: who was refused what, by which rule, from where. Written outside the rolled-back transaction. */
  denied(
    actor: Actor,
    client: ClientInfo,
    permission: string,
    decision: Decision,
    detail: object,
  ): Promise<void> {
    return this.event(client, actor, 'DECISION', 'ACCESS_DENIED', 'DENIED', {
      permission,
      reason: decision.reason,
      policy: decision.policyCode,
      ...detail,
    });
  }

  /** Writes one audit event. Pass the transaction to commit it together with the change it describes. */
  async event(
    client: ClientInfo,
    actor: { userId: number; sessionId?: string | undefined },
    category: AuditCategory,
    eventType: string,
    outcome: AuditOutcome,
    detail: object,
    db: Pick<Database, 'execute'> = this.db,
  ): Promise<void> {
    await writeEvent(db, client, category, eventType, outcome, actor, detail);
  }
}
