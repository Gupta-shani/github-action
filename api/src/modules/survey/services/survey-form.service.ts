import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../auth/services/admin-transaction.service.js';
import type { Tx } from '../../auth/services/auth-audit.service.js';
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import { GisAccess } from '../../gis/services/gis-access.service.js';
import type {
  FormDraftDto,
  FormType,
  MapColoursDto,
} from '../dto/survey.dto.js';
import { checkFields, type FormField } from '../form-rules.js';
import { writeLog } from '../survey-log.js';

export interface SurveyForm {
  id: number;
  type: FormType;
  version: number;
  status: 'DRAFT' | 'PUBLISHED' | 'RETIRED';
  name: string;
  nameHi: string | null;
  fields: FormField[];
  maxDistanceM: number;
  maxAccuracyM: number;
  updatedAt: string;
  updatedBy: string | null;
  publishedAt: string | null;
  publishedBy: string | null;
}

const COLUMNS = sql`f.form_id::int AS id, f.survey_type AS type, f.version, f.status, f.name, f.name_hi AS "nameHi", f.fields, f.max_distance_m::int AS "maxDistanceM",
  f.max_accuracy_m AS "maxAccuracyM", COALESCE(f.updated_at, f.created_at) AS "updatedAt",
  (SELECT u.full_name FROM auth.users u WHERE u.user_id = COALESCE(f.updated_by, f.created_by)) AS "updatedBy",
  f.published_at AS "publishedAt", (SELECT u.full_name FROM auth.users u WHERE u.user_id = f.published_by) AS "publishedBy"`;

export interface MapColours {
  approvedColour: string;
  waitingColour: string;
  updatedAt: string;
  updatedBy: string | null;
}

const COLOURS = sql`c.approved_colour AS "approvedColour", c.waiting_colour AS "waitingColour", c.updated_at AS "updatedAt",
  (SELECT u.full_name FROM auth.users u WHERE u.user_id = c.updated_by) AS "updatedBy"`;

const TYPE_NAME: Record<FormType, string> = {
  SCHEME: 'scheme survey',
  VILLAGE: 'village survey',
};

/**
 * The two survey forms: SCHEME (surveys of a scheme's files) and VILLAGE (of a village's own file). Each has published
 * versions for the app and a draft for the form builder.
 */
@Injectable()
export class SurveyFormService {
  constructor(private readonly access: GisAccess) {}

  private async one(
    tx: Pick<Tx, 'execute'>,
    where: ReturnType<typeof sql>,
  ): Promise<SurveyForm | null> {
    const { rows } = await tx.execute<SurveyForm & Record<string, unknown>>(
      sql`SELECT ${COLUMNS} FROM survey.forms f WHERE ${where}`,
    );
    return rows[0] ?? null;
  }

  /** The published form of this type, and its draft for those who may edit the forms. */
  overview(actor: Actor, client: ClientInfo, type: FormType) {
    return this.access.forAdmin(
      actor,
      client,
      'survey_form.VIEW',
      async (tx) => {
        // The same two conditions as saving: the permission, and a place at the top of the hierarchy.
        const canEdit =
          (await this.access.decideAt(tx, client, 'survey_form.UPDATE', null))
            .allowed &&
          (
            await tx.execute<{ ok: boolean }>(
              sql`SELECT master.admin_is_global() AS ok`,
            )
          ).rows[0]?.ok === true;
        return {
          published: await this.one(
            tx,
            sql`f.survey_type = ${type} AND f.status = 'PUBLISHED'`,
          ),
          draft: canEdit
            ? await this.one(
                tx,
                sql`f.survey_type = ${type} AND f.status = 'DRAFT'`,
              )
            : null,
          canEdit,
        };
      },
    );
  }

  /** One version (the app opens an older one when it filled a survey offline before a new version came out). */
  version(
    actor: Actor,
    client: ClientInfo,
    type: FormType,
    version: number | 'published',
  ) {
    return this.access.forAdmin(
      actor,
      client,
      ['survey_form.VIEW', 'survey.VIEW'],
      async (tx) => {
        const form = await this.one(
          tx,
          sql`f.survey_type = ${type} AND ${version === 'published' ? sql`f.status = 'PUBLISHED'` : sql`f.version = ${version} AND f.status <> 'DRAFT'`}`,
        );
        if (!form)
          throw new NotFoundException(
            version === 'published'
              ? `No ${TYPE_NAME[type]} form has been published yet`
              : 'No such form version',
          );
        return form;
      },
    );
  }

  /** The attributes of the GIS files on the map, by name: what a FILE field may read. */
  attributes(actor: Actor, client: ClientInfo) {
    return this.access.forAdmin(
      actor,
      client,
      'survey_form.UPDATE',
      async (tx) => {
        const { rows } = await tx.execute(sql`
        SELECT a ->> 'name' AS name, mode() WITHIN GROUP (ORDER BY a ->> 'type') AS type, count(DISTINCT l.layer_id)::int AS layers
          FROM gis.layers l JOIN gis.datasets d ON d.dataset_id = l.dataset_id
         CROSS JOIN LATERAL jsonb_array_elements(l.attributes) a
         WHERE l.is_live AND d.status <> 'DELETED'
         GROUP BY 1 ORDER BY 3 DESC, 1 LIMIT 1000`);
        return rows;
      },
    );
  }

  /** The map colours of surveyed plots: every signed-in person reads them (the map draws with them). */
  colours(actor: Actor, client: ClientInfo) {
    return this.access.tx(
      actor,
      client,
      async (tx) =>
        (
          await tx.execute<MapColours & Record<string, unknown>>(
            sql`SELECT ${COLOURS} FROM survey.map_colours c`,
          )
        ).rows[0]!,
    );
  }

  /** Changed like the form: survey_form.UPDATE and a place at the top of the hierarchy. audit.change_log keeps old and new. */
  saveColours(actor: Actor, client: ClientInfo, dto: MapColoursDto) {
    return this.edit(actor, client, async (tx) => {
      const { rows } = await tx.execute<
        MapColours & Record<string, unknown>
      >(sql`
        UPDATE survey.map_colours c SET approved_colour = ${dto.approvedColour.toLowerCase()}, waiting_colour = ${dto.waitingColour.toLowerCase()},
               updated_by = ${actor.userId}, updated_at = now()
         RETURNING ${COLOURS}`);
      return rows[0]!;
    });
  }

  /** Form changes are a global setting: the survey_form.UPDATE permission and a place at the top of the hierarchy. */
  private edit<T>(
    actor: Actor,
    client: ClientInfo,
    work: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    return this.access.forAdmin(
      actor,
      client,
      'survey_form.UPDATE',
      async (tx) => {
        const { rows } = await tx.execute<{ ok: boolean }>(
          sql`SELECT master.admin_is_global() AS ok`,
        );
        if (rows[0]?.ok !== true)
          throw new ForbiddenException(
            'Only someone placed at the top of the hierarchy can change this',
          );
        return work(tx);
      },
    );
  }

  /** Creates or replaces the draft (the next version). Every save is kept in survey.log with the fields before and after. */
  saveDraft(
    actor: Actor,
    client: ClientInfo,
    type: FormType,
    dto: FormDraftDto,
  ) {
    const fields = checkFields(dto.fields);
    return this.edit(actor, client, async (tx) => {
      const before = await this.one(
        tx,
        sql`f.survey_type = ${type} AND f.status = 'DRAFT' FOR UPDATE`,
      );
      const published = await this.one(
        tx,
        sql`f.survey_type = ${type} AND f.status = 'PUBLISHED'`,
      );
      const values = {
        name: dto.name.trim(),
        nameHi: dto.nameHi?.trim() || null,
        fields: JSON.stringify(fields),
        maxDistanceM:
          dto.maxDistanceM ??
          before?.maxDistanceM ??
          published?.maxDistanceM ??
          100,
        maxAccuracyM:
          dto.maxAccuracyM ??
          before?.maxAccuracyM ??
          published?.maxAccuracyM ??
          30,
      };
      const { rows } = before
        ? await tx.execute<{ id: number }>(sql`
            UPDATE survey.forms SET name = ${values.name}, name_hi = ${values.nameHi}, fields = ${values.fields}::jsonb,
                   max_distance_m = ${values.maxDistanceM}, max_accuracy_m = ${values.maxAccuracyM}, updated_by = ${actor.userId}, updated_at = now()
             WHERE form_id = ${before.id} RETURNING form_id::int AS id`)
        : await tx.execute<{ id: number }>(sql`
            INSERT INTO survey.forms (survey_type, version, name, name_hi, fields, max_distance_m, max_accuracy_m, created_by)
            SELECT ${type}, COALESCE(max(version), 0) + 1, ${values.name}, ${values.nameHi}, ${values.fields}::jsonb, ${values.maxDistanceM},
                   ${values.maxAccuracyM}, ${actor.userId}
              FROM survey.forms WHERE survey_type = ${type} RETURNING form_id::int AS id`);
      const draft = (await this.one(tx, sql`f.form_id = ${rows[0]!.id}`))!;
      await writeLog(tx, client, actor, {
        event: 'FORM_SAVED',
        formId: draft.id,
        detail: {
          type,
          version: draft.version,
          before: before
            ? {
                name: before.name,
                fields: before.fields,
                maxDistanceM: before.maxDistanceM,
                maxAccuracyM: before.maxAccuracyM,
              }
            : null,
          after: {
            name: draft.name,
            fields: draft.fields,
            maxDistanceM: draft.maxDistanceM,
            maxAccuracyM: draft.maxAccuracyM,
          },
        },
      });
      return draft;
    });
  }

  /** The draft becomes the published version (frozen, with its fingerprint); the version before is retired. */
  publish(actor: Actor, client: ClientInfo, type: FormType) {
    return this.edit(actor, client, async (tx) => {
      const draft = await this.one(
        tx,
        sql`f.survey_type = ${type} AND f.status = 'DRAFT' FOR UPDATE`,
      );
      if (!draft) throw new NotFoundException('There is no draft to publish');
      if (draft.fields.length === 0)
        throw new BadRequestException(
          'Add at least one field before publishing',
        );
      checkFields(draft.fields);
      const sha = createHash('sha256')
        .update(JSON.stringify(draft.fields))
        .digest('hex');
      const { rows: old } = await tx.execute<{ version: number }>(sql`
        UPDATE survey.forms SET status = 'RETIRED' WHERE survey_type = ${type} AND status = 'PUBLISHED' RETURNING version`);
      await tx.execute(sql`
        UPDATE survey.forms SET status = 'PUBLISHED', fields_sha256 = ${sha}, published_by = ${actor.userId}, published_at = now()
         WHERE form_id = ${draft.id}`);
      await writeLog(tx, client, actor, {
        event: 'FORM_PUBLISHED',
        formId: draft.id,
        detail: {
          type,
          version: draft.version,
          replaces: old[0]?.version ?? null,
          fields: draft.fields.length,
          sha256: sha,
        },
      });
      return (await this.one(tx, sql`f.form_id = ${draft.id}`))!;
    });
  }

  discardDraft(actor: Actor, client: ClientInfo, type: FormType) {
    return this.edit(actor, client, async (tx) => {
      const draft = await this.one(
        tx,
        sql`f.survey_type = ${type} AND f.status = 'DRAFT' FOR UPDATE`,
      );
      if (!draft) throw new NotFoundException('There is no draft');
      await tx.execute(
        sql`DELETE FROM survey.forms WHERE form_id = ${draft.id}`,
      );
      await writeLog(tx, client, actor, {
        event: 'FORM_DISCARDED',
        formId: draft.id,
        detail: { type, version: draft.version, fields: draft.fields },
      });
    });
  }
}
