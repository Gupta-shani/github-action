import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import type { Actor } from '../../auth/services/admin-transaction.service.js';
import type { Tx } from '../../auth/services/auth-audit.service.js';
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import {
  GisAccess,
  type SurveyPermission,
} from '../../gis/services/gis-access.service.js';
import { featureTable } from '../../gis/services/layers.service.js';
import {
  type MapChangeDto,
  type PartDto,
  type PlotShapeDto,
  ReviewDto,
  SubmissionQueryDto,
  SubmitSurveyDto,
} from '../dto/survey.dto.js';
import {
  type Change,
  changed,
  checkValues,
  fieldsOfFile,
  type FormField,
  propertyOf,
} from '../form-rules.js';
import {
  fileAttributes,
  fileView,
  hiddenColumns,
  hidesPlotNo,
  layerIdList,
  layerMasks,
  answersFor,
  partFields,
  surveyFields,
  surveyMasks,
  withoutPlotNumbers,
} from '../visible-layers.js';
import {
  SHORT_SEARCH,
  foundIds,
  idIn,
  likeOf,
  plotNoMatch,
} from '../search.js';

/**
 * Surveys found first for a search of the values when fewer than this hold the words. Telling costs a read of each survey's
 * values as text until this many are met (0.4 s at 50,000), while walking the newest meets a page of common words at once.
 */
const SPARSE_VALUES = 5000;
import { lineageWithoutNumbers, plotLineage } from '../plot-lineage.js';
import {
  changedPlotNo,
  COUNT_CAP,
  DRAWN_PLOT_BASE,
  FILE_PLACES,
  formTypeOf,
  type LayerPlace,
  layerPlace,
  lockScheme,
  mayRead,
  PLOT_NO,
  PLOT_NO_KEYS,
  placeRights,
  SURVEY_WHERE,
  VILLAGE_SCHEMES,
  type VillageScheme,
  plotNoKey,
  plotNoOf,
  requireWebSession,
  seesRow,
  surveyedIn,
  surveyPlace,
  usedPlotNumbers,
} from '../survey-place.js';
import { clockIsOff, geoJson, parseShape } from '../submit-checks.js';
import { checkNewPlot, newPlotProblem } from '../new-plot-rules.js';
import { type SurveyEvent, writeLog } from '../survey-log.js';

const TOO_FAST = { seconds: 120, count: 4 };
/** A part of a divided plot, and what the parts may leave uncovered or overlap: the larger of 1 m² and 0.5% of the plot. */
const MIN_PART_SQ_M = 1;
const COVER_TOLERANCE = { sqM: 1, share: 0.005 };
/** Plots joined must touch: gaps up to this wide between them (common between drawn plots) still count as touching. */
const TOUCH_M = 0.5;

/** The refusal of a join whose plots at these places (1-based, in the order picked) do not touch the first plot picked. */
export function notTouching(
  plots: { id: number | string; plotNo: string | null }[],
  apart: number[],
): string {
  const name = (plot: { id: number | string; plotNo: string | null }) =>
    plot.plotNo ?? String(plot.id);
  const names = apart.map((ord) => name(plots[ord - 1]!)).join(', ');
  return `The plots to merge must touch each other: plot ${names} does not touch plot ${name(plots[0]!)}. Click it again to take it out`;
}

type Kind = SubmitSurveyDto['kind'];
/** Parts of a divide are named A, B, C… on the map and in messages. */
const PART_LETTERS = 'ABCDEFGHIJ';
type Flag =
  | 'MOCK_LOCATION'
  | 'POOR_ACCURACY'
  | 'CLOCK_SKEW'
  | 'TOO_FAST'
  | 'PHOTO_LOCATION_MISMATCH'
  | 'STALE_BASE';

/** What approving needs to know about a submission. */
export interface Approvable {
  id: number;
  kind: Kind;
  layerId: number;
  featureId: number | null;
  schemeCd: number;
  changes: Record<string, Change & { changed?: boolean }>;
  /** A join: every plot joined. A divide: the sub-plots it makes. */
  joined: { featureId: number }[] | null;
  parts: unknown[] | null;
}

const point = (p: { lat: number; lon: number }) =>
  sql`ST_SetSRID(ST_MakePoint(${p.lon}, ${p.lat}), 4326)`;

/** The id of a plot a survey made, for a query with the submission id expression `submission` in scope. */
export const madeId = (submission: string, n: string | number = 0) =>
  sql.raw(`${DRAWN_PLOT_BASE} + ${submission} * 100 + ${n}`);

/** The plots a submission is about: the plot itself, or every plot of a join. */
const plotsOf = (s: {
  kind: Kind;
  featureId: number | null;
  joined?: { featureId: number }[] | null;
}): number[] =>
  s.kind === 'MERGE' && s.joined
    ? s.joined.map((p) => p.featureId)
    : s.featureId === null
      ? []
      : [s.featureId];
const bigints = (ids: number[]) => sql`${`{${ids.join(',')}}`}::bigint[]`;

/**
 * A plot's status follows its surveys: waiting while any survey of it waits, approved once any was, else how the last one
 * ended. So a rejected survey never hides the approved values the plot already has.
 */
const plotStatus = (
  ended: string,
) => sql`CASE WHEN EXISTS (SELECT 1 FROM survey.submissions x WHERE x.layer_id = fs.layer_id AND x.feature_id = fs.feature_id
                                                            AND x.status = 'SUBMITTED') THEN 'SUBMITTED'
                                            WHEN fs.last_approved_id IS NOT NULL THEN 'APPROVED' ELSE ${ended} END`;

/** May the caller decide this survey: waiting, not their own, the review permission at its place (access a), and listed for its scheme. */
const MAY_REVIEW = (
  userId: number,
) => sql`s.status = 'SUBMITTED' AND s.user_id <> ${userId} AND a.can_approve
  AND EXISTS (SELECT 1 FROM survey.scheme_reviewers sr WHERE sr.scheme_cd = s.scheme_cd AND sr.user_id = ${userId})`;

/**
 * The visits a plot has had, by anyone (a change made on the web map is no visit): the surveys of it (a join counts for every plot in it) and the survey that made it
 * (a new plot, a join, or the divide that cut a sub-plot). A fix of a returned survey is the same visit, not another.
 */
const visitsOf = (layerId: number, featureId: number) => sql`
  (SELECT count(*)::int FROM survey.submissions x
    WHERE x.layer_id = ${layerId} AND x.resubmits_id IS NULL AND x.location IS NOT NULL
      AND (x.feature_id = ${featureId}
           OR x.joined @> jsonb_build_array(jsonb_build_object('featureId', ${featureId}::bigint))
           OR x.submission_id = (SELECT origin_submission_id FROM survey.feature_state
                                  WHERE layer_id = ${layerId} AND feature_id = ${featureId})))`;

/**
 * Puts an approved submission into the plots' current state (survey.feature_state); map tiles, the attribute table and
 * exports read it. Used by the checker's approval and by approval without review.
 *  - EDIT: the changed values over the current ones, the new shape, version + 1. The last approval wins (STALE_BASE warns).
 *  - NEW_PLOT: a plot of its own with the typed number.
 *  - SPLIT: the plot takes its part's shape and answers (its new number is one of its changes); every other part becomes a sub-plot with its number
 *    (typed, or 45.1, 45.2…) and the plot's values with the part's own answers over them.
 *  - MERGE: one new plot with the typed number and the first plot's values; the plots joined leave the map.
 * A survey (it has the phone's location) also marks the plot surveyed (last_surveyed_id); a change made on the web map
 * (no location) does not, and a
 * sub-plot is surveyed only by a survey of its own.
 */
export async function applyApproval(
  tx: Pick<Tx, 'execute'>,
  s: Approvable,
): Promise<void> {
  const values: Record<string, unknown> = {};
  for (const change of Object.values(s.changes)) {
    if (
      s.kind === 'NEW_PLOT'
        ? change.new !== null
        : (change.changed ?? changed(change))
    )
      values[change.property] = change.new;
  }
  const key = await plotNoKey(tx, s.layerId);
  const sid = sql.raw(String(s.id));
  if (s.kind === 'NEW_PLOT' || s.kind === 'MERGE') {
    // A joined plot starts from the first plot's values as they stand.
    const base =
      s.kind === 'MERGE'
        ? sql`COALESCE((SELECT COALESCE(fs.current_values, f.properties) FROM (SELECT 1) one
                       LEFT JOIN survey.feature_state fs ON fs.layer_id = ${s.layerId} AND fs.feature_id = ${s.featureId}
                       LEFT JOIN ${featureTable(s.layerId)} f ON f.feature_id = ${s.featureId}), '{}'::jsonb)`
        : sql`'{}'::jsonb`;
    await tx.execute(sql`
      INSERT INTO survey.feature_state (layer_id, feature_id, scheme_cd, status, current_values, current_geometry, version,
                                        last_submission_id, last_approved_id, origin_submission_id, last_surveyed_id)
      SELECT layer_id, ${madeId('submission_id')}, scheme_cd, 'APPROVED',
             ${base} || ${JSON.stringify(values)}::jsonb || jsonb_build_object(${key}::text, plot_no), new_geometry, 1,
             submission_id, submission_id, submission_id, CASE WHEN location IS NOT NULL THEN submission_id END
        FROM survey.submissions WHERE submission_id = ${s.id}`);
    if (s.kind === 'MERGE') {
      await tx.execute(sql`
        UPDATE survey.feature_state SET status = 'APPROVED', gone_submission_id = ${s.id}, version = version + 1, last_approved_id = ${s.id}
         WHERE layer_id = ${s.layerId} AND feature_id = ANY(${bigints(plotsOf(s))})`);
    }
  } else {
    // A new boundary may not take back land of a sub-plot cut from this plot (an edit drawn before the divide, approved after).
    if (s.kind === 'EDIT') {
      const { rows } = await tx.execute(sql`
        SELECT 1 FROM survey.feature_state c, survey.submissions sub
         WHERE sub.submission_id = ${s.id} AND c.layer_id = ${s.layerId} AND c.parent_feature_id = ${s.featureId}
           AND c.gone_submission_id IS NULL AND ST_Intersects(c.current_geometry, sub.new_geometry)
           AND ST_Area(ST_Intersection(c.current_geometry, sub.new_geometry)::geography)
               > GREATEST(${COVER_TOLERANCE.sqM}, ST_Area(c.current_geometry::geography) * ${COVER_TOLERANCE.share})
         LIMIT 1`);
      if (rows.length) {
        throw new ConflictException(
          'The new boundary covers a sub-plot cut from this plot. It must be drawn again on the plot as it is now',
        );
      }
    }
    // EDIT and SPLIT: the plot itself. The imported values are read only when it has no approved values yet.
    await tx.execute(sql`
      UPDATE survey.feature_state fs
         SET status = ${plotStatus('APPROVED')},
             current_values = COALESCE(fs.current_values,
                                       (SELECT f.properties FROM ${featureTable(s.layerId)} f WHERE f.feature_id = fs.feature_id),
                                       '{}'::jsonb) || ${JSON.stringify(values)}::jsonb,
             current_geometry = COALESCE((SELECT new_geometry FROM survey.submissions WHERE submission_id = ${s.id}), fs.current_geometry),
             version = fs.version + 1,
             last_approved_id = ${s.id},
             last_surveyed_id = CASE WHEN (SELECT location IS NOT NULL FROM survey.submissions WHERE submission_id = ${s.id})
                                     THEN ${s.id} ELSE fs.last_surveyed_id END
       WHERE fs.layer_id = ${s.layerId} AND fs.feature_id = ${s.featureId}`);
    if (s.kind === 'SPLIT') {
      await tx.execute(sql`
        INSERT INTO survey.feature_state (layer_id, feature_id, scheme_cd, status, current_values, current_geometry, version,
                                          last_submission_id, last_approved_id, origin_submission_id, parent_feature_id)
        SELECT ${s.layerId}, ${madeId(String(s.id), 'p.ord')}, ${s.schemeCd}, 'APPROVED',
               parent.current_values
                 || COALESCE((SELECT jsonb_object_agg(c.value ->> 'property', c.value -> 'new') FROM jsonb_each(p.v -> 'changes') c), '{}'::jsonb)
                 || jsonb_build_object(${key}::text, p.v ->> 'no'),
               ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON(p.v -> 'geometry'), 4326)), 1, ${sid}, ${sid}, ${sid}, ${s.featureId}
          FROM survey.submissions sub
          CROSS JOIN LATERAL jsonb_array_elements(sub.parts) WITH ORDINALITY p(v, ord)
          JOIN survey.feature_state parent ON parent.layer_id = ${s.layerId} AND parent.feature_id = ${s.featureId}
         WHERE sub.submission_id = ${s.id}`);
    }
  }
  // The file's plot count follows: a new plot adds one, a divide its sub-plots, a join one for all it replaced.
  const added =
    s.kind === 'NEW_PLOT'
      ? 1
      : s.kind === 'SPLIT'
        ? (s.parts?.length ?? 0)
        : s.kind === 'MERGE'
          ? 1 - (s.joined?.length ?? 0)
          : 0;
  if (added !== 0) {
    await tx.execute(sql`
      WITH layer AS (UPDATE gis.layers SET feature_count = feature_count + ${added} WHERE layer_id = ${s.layerId} RETURNING dataset_id)
      UPDATE gis.datasets d SET feature_count = d.feature_count + ${added} FROM layer WHERE d.dataset_id = layer.dataset_id`);
  }
  // A survey-made layer ("Surveyor-added plots") has no import to measure it: its extent and villages follow its plots.
  await tx.execute(sql`
    WITH box AS (SELECT ST_Envelope(ST_Extent(current_geometry)::geometry) AS g
                   FROM survey.feature_state WHERE layer_id = ${s.layerId} AND gone_submission_id IS NULL),
         layer AS (UPDATE gis.layers l SET bbox = CASE WHEN GeometryType(box.g) = 'POLYGON' THEN box.g END
                     FROM box WHERE l.layer_id = ${s.layerId} AND l.source_layer = 'survey' RETURNING l.dataset_id, l.bbox),
         dataset AS (UPDATE gis.datasets d SET bbox = layer.bbox FROM layer WHERE d.dataset_id = layer.dataset_id RETURNING d.dataset_id)
    INSERT INTO gis.dataset_villages (dataset_id, village_id)
    SELECT dataset.dataset_id, sub.village_id FROM dataset, survey.submissions sub
     WHERE sub.submission_id = ${s.id} AND sub.village_id IS NOT NULL
    ON CONFLICT DO NOTHING`);
}

/** Names joined for one line, each once ("A, B"); null for none. */
const joinNames = (names: (string | null)[]): string | null =>
  [...new Set(names.filter((name) => name))].join(', ') || null;

/**
 * Where a plot is, by its file: a scheme's file names its zone and scheme; a village's own file names its village and the
 * scheme it lies in with its zone, or, when it lies in several, each scheme with its own zone ("A (Zone 1), B (Zone 6)").
 */
async function plotPlace(tx: Pick<Tx, 'execute'>, place: LayerPlace) {
  if (place.schemeCd > 0) {
    return {
      surveyType: 'SCHEME' as const,
      zoneName: place.zoneName,
      schemeName: place.schemeName,
      villageName: null,
    };
  }
  const { rows } = await tx.execute<{ schemes: VillageScheme[] }>(
    sql`SELECT ${VILLAGE_SCHEMES(String(-place.schemeCd))} AS schemes`,
  );
  const schemes = rows[0]!.schemes;
  const one = schemes.length === 1 ? schemes[0]! : null;
  return {
    surveyType: 'VILLAGE' as const,
    zoneName: one?.zoneName ?? null,
    schemeName: one
      ? one.name
      : joinNames(
          schemes.map((scheme) =>
            scheme.zoneName
              ? `${scheme.name} (${scheme.zoneName})`
              : scheme.name,
          ),
        ),
    villageName: place.schemeName,
  };
}

/** Survey submissions: submit (app or web), list, detail, plot, review. Access is decided by the database per plot's place. */
@Injectable()
export class SubmissionsService {
  constructor(private readonly access: GisAccess) {}

  /** Allowed at the file's place, or a 403 naming the rule that refused it. */
  private async require(
    tx: Tx,
    client: ClientInfo,
    permission: SurveyPermission,
    place: LayerPlace,
  ): Promise<void> {
    const decision = await this.access.decideAt(
      tx,
      client,
      permission,
      place.nodeCd,
    );
    if (!decision.allowed) {
      throw new ForbiddenException(
        await this.access.refusalMessage(tx, decision),
      );
    }
  }

  /**
   * Plot numbers typed for the parts of a divide: all or none, each once, and free in the file (the plot being divided may
   * pass its number on).
   */
  private async checkPartNumbers(
    tx: Tx,
    layerId: number,
    featureId: number,
    ownNo: string | null,
    parts: PartDto[],
  ): Promise<void> {
    const numbers = parts.map((part) => part.plotNo);
    if (numbers.every((no) => no === undefined)) return;
    if (numbers.some((no) => no === undefined))
      throw new BadRequestException('Give every part its plot number');
    const lower = numbers.map((no) => no!.toLowerCase());
    const twice = numbers.find(
      (no, index) => lower.indexOf(no!.toLowerCase()) !== index,
    );
    if (twice !== undefined)
      throw new BadRequestException(`Two parts have the plot number ${twice}`);
    await this.checkNumbersFree(tx, layerId, [featureId], numbers as string[], [
      ownNo,
    ]);
  }

  /**
   * Numbers for the sub-plots of a divide whose numbers were not typed: on from the plot's earlier sub-plots (45.1, 45.2…),
   * skipping any number already used in the file.
   */
  private async nextSubNumbers(
    tx: Tx,
    layerId: number,
    featureId: number,
    number: string,
    children: number,
    count: number,
  ): Promise<string[]> {
    const numbers: string[] = [];
    let next = children;
    while (numbers.length < count) {
      const tried = Array.from(
        { length: count - numbers.length },
        () => `${number}.${++next}`,
      );
      const used = new Set(
        (await usedPlotNumbers(tx, layerId, [featureId], tried)).map((no) =>
          no.toLowerCase(),
        ),
      );
      numbers.push(...tried.filter((no) => !used.has(no.toLowerCase())));
    }
    return numbers;
  }

  /**
   * 409 when a plot number is already used in the file (usedNumbers). The plots this change replaces (`except`) pass their
   * own numbers (`own`) on, even where an imported file already has that number twice. Saves of a scheme run one at a time
   * (lockScheme), so two changes cannot take the same number together.
   */
  private async checkNumbersFree(
    tx: Tx,
    layerId: number,
    except: number[],
    numbers: string[],
    own: (string | null)[],
  ): Promise<void> {
    const passed = new Set(
      own.filter((no) => no !== null).map((no) => no!.toLowerCase()),
    );
    const used = await usedPlotNumbers(
      tx,
      layerId,
      except,
      numbers.filter((no) => !passed.has(no.toLowerCase())),
    );
    if (used[0] !== undefined)
      throw new ConflictException(
        `Plot number ${used[0]} is already used in this file`,
      );
  }

  /** Checks a submission before anything is read: what each kind of survey must carry, and must not. */
  private checkKind(dto: PlotShapeDto): void {
    const kind = dto.kind;
    if ((kind === 'NEW_PLOT') === (dto.featureId !== undefined)) {
      throw new BadRequestException(
        kind === 'NEW_PLOT'
          ? 'A new plot has no featureId'
          : 'Name the plot (featureId)',
      );
    }
    if (
      dto.layerId === undefined &&
      !(kind === 'NEW_PLOT' && dto.schemeCd !== undefined)
    ) {
      throw new BadRequestException(
        "Name the plot's file (layerId), or for a new plot outside every file its scheme (schemeCd)",
      );
    }
    if (kind === 'NEW_PLOT' && !dto.geometry)
      throw new BadRequestException('Draw the new plot (geometry)');
    if (
      (kind === 'NEW_PLOT' || kind === 'MERGE') !==
      (dto.plotNo !== undefined)
    ) {
      throw new BadRequestException(
        kind === 'NEW_PLOT' || kind === 'MERGE'
          ? 'Give the plot number (plotNo)'
          : 'Only a new or merged plot is given a number',
      );
    }
    if (
      (kind === 'SPLIT') !==
      (dto.parts !== undefined && dto.keepPart !== undefined)
    ) {
      throw new BadRequestException(
        kind === 'SPLIT'
          ? 'Send the parts (parts) and the one keeping the number (keepPart)'
          : 'Only a split has parts',
      );
    }
    if (kind === 'SPLIT' && dto.keepPart! >= dto.parts!.length)
      throw new BadRequestException('keepPart names no part');
    if ((kind === 'MERGE') !== (dto.joinWith !== undefined)) {
      throw new BadRequestException(
        kind === 'MERGE'
          ? 'Name the plots to merge (joinWith)'
          : 'Only a merge names other plots',
      );
    }
    if (
      kind === 'MERGE' &&
      new Set([dto.featureId, ...dto.joinWith!]).size !==
        dto.joinWith!.length + 1
    ) {
      throw new BadRequestException('A plot is named twice in the merge');
    }
    if ((kind === 'SPLIT' || kind === 'MERGE') && dto.geometry) {
      throw new BadRequestException(
        'A split or merged plot takes its shape from its parts',
      );
    }
  }

  /** A survey from the app. */
  submit(actor: Actor, client: ClientInfo, dto: SubmitSurveyDto) {
    if (new Set(dto.photoUuids).size !== dto.photoUuids.length)
      throw new BadRequestException('A photo is listed twice');
    return this.save(actor, client, dto, dto);
  }

  /**
   * A change of plots made on the web map: the shapes only (no form, photos or phone location), by someone allowed
   * survey_plot.UPDATE there, saved and approved at once. Only a web session may send one. A plot's boundary is not
   * changed on the web map: only divide, join and a new plot. A new plot carries its form answers and must meet the
   * new-plot rules (NEW_PLOT_RULES).
   */
  changeOnMap(actor: Actor, client: ClientInfo, dto: MapChangeDto) {
    if (dto.kind === 'EDIT')
      throw new BadRequestException(
        'The boundary of a plot cannot be changed on the web map',
      );
    // Saved without review, so every plot of a join must be as it was shown (a stale one refuses the join).
    if (dto.kind === 'MERGE' && !dto.joinVersions)
      throw new BadRequestException(
        'Name the version of every plot merged (joinVersions)',
      );
    return this.save(actor, client, dto, null);
  }

  /** `survey` is the app's whole survey; null for a change made on the web map. */
  private async save(
    actor: Actor,
    client: ClientInfo,
    dto: PlotShapeDto,
    survey: SubmitSurveyDto | null,
  ) {
    this.checkKind(dto);
    const kind = dto.kind;
    // What a resend must repeat: the survey itself, not how it travelled (network, sent offline).
    const {
      networkType: _network,
      sentOffline: _offline,
      ...sent
    } = dto as Partial<SubmitSurveyDto>;
    const sha = (body: object) =>
      createHash('sha256').update(JSON.stringify(body)).digest('hex');
    const payloadSha = sha(sent);
    return this.access.tx(actor, client, async (tx) => {
      // A resend that arrives while the first is still being saved waits for it, then answers with its result.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext('survey-client-uuid'), hashtext(${dto.clientUuid}))`,
      );
      // A resend of a submission already received answers with the first result.
      const { rows: seen } = await tx.execute<{
        id: number;
        userId: number;
        status: string;
        flags: string[];
        sha: string | null;
      }>(sql`
        SELECT submission_id::int AS id, user_id::int AS "userId", status, flags, payload_sha256 AS sha
          FROM survey.submissions WHERE client_uuid = ${dto.clientUuid}::uuid`);
      if (seen[0]) {
        if (seen[0].userId !== actor.userId)
          throw new BadRequestException(
            'This survey id cannot be used. Make a new one',
          );
        // A survey stored before the hash left out how it travelled was hashed whole: that hash still marks a resend.
        if (
          seen[0].sha !== null &&
          seen[0].sha !== payloadSha &&
          seen[0].sha !== sha(dto)
        )
          throw new ConflictException(
            'This survey id was already used for a different survey. Make a new one',
          );
        return {
          id: seen[0].id,
          status: seen[0].status,
          flags: seen[0].flags,
          duplicate: true,
        };
      }
      if (!survey) await requireWebSession(tx);
      const place = await surveyPlace(
        tx,
        this.access,
        client,
        actor,
        dto,
        survey ? 'survey.CREATE' : 'survey_plot.UPDATE',
      );
      const layerId = place.layerId;
      // The columns hidden from the person in this file. On the web map the file must also be one they may see there, and a
      // plot number hidden from them cannot be typed.
      const hidden = survey
        ? ((await hiddenColumns(tx, this.access, client, [layerId])).get(
            layerId,
          ) ?? [])
        : await fileView(tx, this.access, client, layerId);
      if (
        !survey &&
        hidesPlotNo(hidden) &&
        (dto.plotNo !== undefined ||
          dto.parts?.some((part) => part.plotNo !== undefined))
      ) {
        throw new ForbiddenException(
          'Plot numbers are hidden from you in this file',
        );
      }
      await lockScheme(tx, place.schemeCd);
      const where = await surveyedIn(tx, place, dto.parentSchemeCd);

      // The answers of the form version the app filled (an older published one still counts); the distance and GPS accuracy
      // limits are always the current published form's. A village's own file is surveyed with the village form.
      const formType = formTypeOf(place.schemeCd);
      const { rows: forms } = await tx.execute<{
        id: number;
        fields: FormField[];
        maxDistanceM: number;
        maxAccuracyM: number;
      }>(sql`
        SELECT f.form_id::int AS id, f.fields, cur.max_distance_m::int AS "maxDistanceM", cur.max_accuracy_m AS "maxAccuracyM"
          FROM survey.forms f
         CROSS JOIN (SELECT max_distance_m, max_accuracy_m FROM survey.forms WHERE survey_type = ${formType} AND status = 'PUBLISHED') cur
         WHERE f.survey_type = ${formType}
           AND ${survey ? sql`f.version = ${survey.formVersion} AND f.status IN ('PUBLISHED', 'RETIRED')` : sql`f.status = 'PUBLISHED'`}
         ORDER BY f.version DESC LIMIT 1`);
      const form = forms[0];
      if (!form) {
        throw new BadRequestException(
          survey
            ? `This ${formType === 'VILLAGE' ? 'village' : 'scheme'} survey form version was never published. Download the form again`
            : `Publish the ${formType === 'VILLAGE' ? 'village' : 'scheme'} survey form first`,
        );
      }

      // The plots this survey is about, as they stand now (approved values and shape over the imported ones).
      const ids =
        kind === 'MERGE'
          ? [dto.featureId!, ...dto.joinWith!]
          : dto.featureId === undefined
            ? []
            : [dto.featureId];
      const { rows: plots } = await tx.execute<{
        id: number;
        values: Record<string, unknown>;
        version: number;
        plotNo: string | null;
        polygon: boolean;
      }>(sql`
        SELECT id::float8 AS id, COALESCE(s.current_values, f.properties, '{}'::jsonb) AS values, COALESCE(s.version, 0) AS version,
               ${plotNoOf('COALESCE(s.current_values, f.properties)')} AS "plotNo",
               ST_Dimension(COALESCE(s.current_geometry, f.geom)) = 2 AS polygon
          FROM unnest(${bigints(ids)}) WITH ORDINALITY i(id, ord)
          LEFT JOIN ${featureTable(layerId)} f ON f.feature_id = i.id
          LEFT JOIN survey.feature_state s ON s.layer_id = ${layerId} AND s.feature_id = i.id
         WHERE (f.feature_id IS NOT NULL OR s.current_geometry IS NOT NULL) AND s.gone_submission_id IS NULL
         ORDER BY i.ord`);
      if (plots.length !== ids.length)
        throw new NotFoundException(
          ids.length > 1
            ? 'A plot of the merge was not found'
            : 'Plot not found',
        );
      const current = plots[0]?.values ?? {};
      const version = plots[0]?.version ?? 0;
      // The web map names the version of every plot of a join it showed: a join of a plot changed since is refused below.
      const staleJoin =
        !!dto.joinVersions &&
        (dto.joinVersions.length !== plots.length - 1 ||
          dto.joinVersions.some(
            (seen, index) => seen !== plots[index + 1]!.version,
          ));
      if (
        (kind === 'SPLIT' || kind === 'MERGE') &&
        !plots.every((plot) => plot.polygon)
      ) {
        throw new BadRequestException(
          'Only plots with an area can be split or merged',
        );
      }

      // A divide or join replaces plots, so it waits alone: while one waits for review its plots take no other survey,
      // and a plot with any survey waiting is not divided or joined until that is decided. A web map change is saved at
      // once, so it waits for every survey of its plots (approving one later would silently undo the change).
      if (ids.length > 0) {
        const reshaping = kind === 'SPLIT' || kind === 'MERGE' || !survey;
        const { rows: busy } = await tx.execute<{ id: number; kind: Kind }>(sql`
          SELECT submission_id::int AS id, kind FROM survey.submissions
           WHERE layer_id = ${layerId} AND status = 'SUBMITTED' AND (kind IN ('SPLIT', 'MERGE') OR ${reshaping})
             AND (feature_id = ANY(${bigints(ids)})
                  OR EXISTS (SELECT 1 FROM jsonb_array_elements(joined) j WHERE (j ->> 'featureId')::bigint = ANY(${bigints(ids)})))
           LIMIT 1`);
        if (busy[0]) {
          throw new ConflictException(
            busy[0].kind === 'SPLIT' || busy[0].kind === 'MERGE'
              ? `A plot here is in a split or merge waiting for review (survey #${busy[0].id})`
              : survey
                ? `A plot here has a survey waiting for review (survey #${busy[0].id}): it can be split or merged once that is decided`
                : `A plot here has a survey waiting for review (survey #${busy[0].id}): it can be changed once that is decided`,
          );
        }
      }

      const resubmitsId = survey?.resubmitsId;
      if (resubmitsId !== undefined) {
        const { rows } = await tx.execute<{ ok: boolean }>(sql`
          SELECT status = 'RETURNED' AND user_id = ${actor.userId} AND layer_id = ${layerId} AND kind = ${kind}
                 AND feature_id IS NOT DISTINCT FROM ${dto.featureId ?? null}::bigint AS ok
            FROM survey.submissions WHERE submission_id = ${resubmitsId}
             AND NOT EXISTS (SELECT 1 FROM survey.submissions r WHERE r.resubmits_id = ${resubmitsId})`);
        if (!rows[0]?.ok)
          throw new ConflictException(
            'Only your own returned survey of this plot can be sent again, once',
          );
      }

      // The visit: the plot's visits so far by anyone, plus one (a new plot's is the first). A fix of a returned survey is
      // the same visit. A web map change is no visit: it carries the number of the last one (at least 1).
      const { rows: visits } = await tx.execute<{ n: number }>(
        resubmitsId !== undefined
          ? sql`SELECT visit_no::int AS n FROM survey.submissions WHERE submission_id = ${resubmitsId}`
          : dto.featureId === undefined
            ? sql`SELECT 1 AS n`
            : sql`SELECT GREATEST(${visitsOf(layerId, dto.featureId)} + ${survey ? 1 : 0}, 1) AS n`,
      );
      const visitNo = visits[0]!.n;

      // Photos are uploaded on their own first; here they are counted per field and joined to this submission.
      const photos = !survey
        ? []
        : (
            await tx.execute<{
              id: number;
              fieldKey: string;
              far: boolean | null;
            }>(sql`
        SELECT photo_id::int AS id, field_key AS "fieldKey",
               CASE WHEN capture_location IS NOT NULL
                    THEN ST_Distance(capture_location::geography, ${point(survey.location)}::geography) > ${form.maxDistanceM} END AS far
          FROM survey.photos
         WHERE upload_uuid = ANY(${`{${survey.photoUuids.join(',')}}`}::uuid[]) AND uploaded_by = ${actor.userId}
           AND submission_id IS NULL AND layer_id = ${layerId} AND feature_id IS NOT DISTINCT FROM ${dto.featureId ?? null}::bigint
         FOR UPDATE`)
          ).rows; // locked, so the photo sweeper skips them until this survey is saved
      if (survey && photos.length !== survey.photoUuids.length) {
        throw new BadRequestException(
          'Some photos have not been uploaded yet, or belong to another plot',
        );
      }
      const photoCounts: Record<string, number> = {};
      for (const photo of photos)
        photoCounts[photo.fieldKey] = (photoCounts[photo.fieldKey] ?? 0) + 1;

      // The answers: the app's form; on the web map only a divide carries answers (each part's, the kept part's are the
      // plot's), without photos and without the columns hidden from the caller. Other changes keep the plot's values.
      // Only the fields this file has, and not hidden from the person, are answered; an answer to another (an older app sends
      // them, or the app was not shown the value) is dropped, not refused, and the stored value stays as it is.
      const fields = surveyFields(
        form.fields,
        await fileAttributes(tx, layerId),
        hidden,
      );
      const fileAnswers = (values: Record<string, unknown>) =>
        answersFor(form.fields, fields, values);
      const newOnMap = !survey && kind === 'NEW_PLOT';
      const answerFields =
        kind === 'SPLIT' || newOnMap
          ? await partFields(tx, form.fields, layerId, hidden)
          : [];
      const partAnswers = (index: number, values: Record<string, unknown>) => {
        try {
          return checkValues(answerFields, current, fileAnswers(values), {});
        } catch (error) {
          if (error instanceof BadRequestException)
            throw new BadRequestException(
              `Part ${PART_LETTERS[index]}: ${error.message}`,
            );
          throw error;
        }
      };
      const keptValues =
        kind === 'SPLIT' ? dto.parts![dto.keepPart!]!.values : undefined;
      const changes = survey
        ? checkValues(fields, current, fileAnswers(survey.values), photoCounts)
        : keptValues
          ? partAnswers(dto.keepPart!, keptValues)
          : newOnMap
            ? checkValues(
                answerFields,
                {},
                fileAnswers((dto as MapChangeDto).values ?? {}),
                {},
              )
            : {};
      const stored: Record<string, Change & { changed: boolean }> = {};
      for (const [key, change] of Object.entries(changes))
        stored[key] = { ...change, changed: changed(change) };
      // A divide numbers its sub-plots from the plot's number (45.1, 45.2…): that number cannot change in the same survey.
      if (kind === 'SPLIT' && changedPlotNo(stored) !== null) {
        throw new BadRequestException(
          "Change the plot's number in a survey of its own, not while splitting it",
        );
      }
      // A survey that changes the plot's number (its Plot_No answer) needs a number free in the file.
      const editedNo = kind === 'EDIT' ? changedPlotNo(stored) : null;
      if (editedNo !== null)
        await this.checkNumbersFree(
          tx,
          layerId,
          ids,
          [editedNo],
          [plots[0]!.plotNo],
        );
      // ...unless the parts' numbers are typed: then the part staying the plot may have a new one, kept as a change (checked
      // free with the other parts' numbers below).
      const keptNo =
        kind === 'SPLIT' ? dto.parts![dto.keepPart!]!.plotNo : undefined;
      if (keptNo !== undefined && keptNo !== plots[0]!.plotNo) {
        const key =
          Object.keys(stored).find((name) =>
            PLOT_NO_KEYS.includes(stored[name]!.property.toLowerCase()),
          ) ?? 'plot_no';
        stored[key] = {
          label: 'Plot number',
          property: await plotNoKey(tx, layerId),
          source: 'FILE',
          old: plots[0]!.plotNo,
          new: keptNo,
          changed: true,
        };
      }

      // Shapes: checked first (type, range, size, GeoJSON), then measured in the database. `target` is the plot as it stands
      // (a join: all its plots together); the distance is from the phone to it (none from the web).
      if (dto.geometry) await parseShape(tx, dto.geometry);
      for (const part of dto.parts ?? [])
        await parseShape(tx, part.geometry, 'A part');
      const shape = dto.geometry ? geoJson(dto.geometry) : sql`NULL::geometry`;
      const standing = (
        id: unknown,
      ) => sql`(SELECT COALESCE(s.current_geometry, f.geom) FROM (SELECT 1) one
                   LEFT JOIN ${featureTable(layerId)} f ON f.feature_id = ${id}
                   LEFT JOIN survey.feature_state s ON s.layer_id = ${layerId} AND s.feature_id = ${id})`;
      const target: SQL =
        kind === 'NEW_PLOT'
          ? shape
          : kind === 'MERGE'
            ? sql`(SELECT ST_Union(${standing(sql.raw('i.id'))}) FROM unnest(${bigints(ids)}) i(id))`
            : standing(dto.featureId);
      let newShape: SQL = shape;
      let oldShape: SQL =
        kind === 'EDIT' && dto.geometry ? target : sql`NULL::geometry`;
      let parts:
        | {
            no: string;
            geometry: unknown;
            areaSqM: number;
            changes?: Record<string, Change>;
          }[]
        | null = null;

      if (kind === 'SPLIT') {
        const partsJson = JSON.stringify(
          dto.parts!.map((part) => part.geometry),
        );
        const partsSql = sql`SELECT e.ord, ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON(e.v), 4326)) AS g FROM jsonb_array_elements(${partsJson}::jsonb) WITH ORDINALITY e(v, ord)`;
        // Validity first, on its own: a union of a part that crosses itself would fail in PostGIS instead of being refused.
        const { rows: validity } = await tx.execute<{
          parts: boolean;
          plot: boolean;
        }>(sql`
            SELECT bool_and(ST_IsValid(p.g) AND NOT ST_IsEmpty(p.g) AND ST_Dimension(p.g) = 2) AS parts, ST_IsValid(${target}) AS plot FROM (${partsSql}) p`);
        if (!validity[0]!.plot)
          throw new BadRequestException(
            "This plot's boundary crosses itself, so it cannot be split. Have its boundary corrected first",
          );
        if (!validity[0]!.parts)
          throw new BadRequestException(
            'A part crosses itself or has no area. Cut the plot again',
          );
        const { rows } = await tx.execute<{
          minArea: number;
          area: number;
          uncovered: number;
          overlap: number;
          areas: number[];
          children: number;
        }>(sql`
            WITH t AS (SELECT ${target} AS g),
                 p AS (${partsSql})
            SELECT min(ST_Area(p.g::geography)) AS "minArea", (SELECT ST_Area(g::geography) FROM t) AS area,
                   ST_Area(ST_SymDifference(ST_Union(p.g), (SELECT g FROM t))::geography) AS uncovered,
                   sum(ST_Area(p.g::geography)) - ST_Area(ST_Union(p.g)::geography) AS overlap,
                   json_agg(ST_Area(p.g::geography) ORDER BY p.ord) AS areas,
                   (SELECT count(*)::int FROM survey.feature_state c WHERE c.layer_id = ${layerId} AND c.parent_feature_id = ${dto.featureId}) AS children
              FROM p`);
        const check = rows[0]!;
        if (check.minArea < MIN_PART_SQ_M)
          throw new BadRequestException(
            `A part is smaller than ${MIN_PART_SQ_M} m²`,
          );
        const tolerance = Math.max(
          COVER_TOLERANCE.sqM,
          check.area * COVER_TOLERANCE.share,
        );
        if (check.uncovered > tolerance || check.overlap > tolerance) {
          throw new BadRequestException(
            'The parts must cover the plot exactly, without gaps or overlaps. Cut the plot again',
          );
        }
        // Each part has its typed number; without typed numbers the kept part keeps the plot's and the others are numbered
        // on from the plot's earlier sub-plots: 45.1, 45.2… (a plot whose file has no number: by its id).
        await this.checkPartNumbers(
          tx,
          layerId,
          dto.featureId!,
          plots[0]!.plotNo,
          dto.parts!,
        );
        const autoNumbers =
          dto.parts![0]!.plotNo === undefined
            ? await this.nextSubNumbers(
                tx,
                layerId,
                dto.featureId!,
                plots[0]!.plotNo ?? String(dto.featureId),
                check.children,
                dto.parts!.length - 1,
              )
            : [];
        parts = dto.parts!.flatMap((part, index) =>
          index === dto.keepPart
            ? []
            : [
                {
                  no: part.plotNo ?? autoNumbers.shift()!,
                  geometry: part.geometry,
                  areaSqM: check.areas[index]!,
                  ...(part.values
                    ? { changes: partAnswers(index, part.values) }
                    : {}),
                },
              ],
        );
        newShape = geoJson(dto.parts![dto.keepPart!]!.geometry);
        oldShape = target;
      }

      // A new or joined plot's typed number is free in the file too (a join may keep a number of a plot it joins).
      if (dto.plotNo !== undefined)
        await this.checkNumbersFree(
          tx,
          layerId,
          ids,
          [dto.plotNo],
          plots.map((plot) => plot.plotNo),
        );

      if (kind === 'MERGE') {
        // Plots in one touching group with the plot the join started from; the others are named, so the person knows
        // which pick to take out (a click near an edge may have picked the neighbour).
        const { rows: apart } = await tx.execute<{ ord: number }>(sql`
          WITH c AS (
            SELECT i.ord, ST_ClusterDBSCAN(ST_Buffer(${standing(sql.raw('i.id'))}::geography, ${TOUCH_M})::geometry, 0, 1) OVER () AS grp
              FROM unnest(${bigints(ids)}) WITH ORDINALITY i(id, ord))
          SELECT ord::int FROM c WHERE grp IS DISTINCT FROM (SELECT grp FROM c WHERE ord = 1) ORDER BY ord`);
        if (apart.length)
          throw new BadRequestException(
            notTouching(
              plots,
              apart.map(({ ord }) => ord),
            ),
          );
        newShape = target;
        oldShape = sql`(SELECT ST_Collect(${standing(sql.raw('i.id'))}) FROM unnest(${bigints(ids)}) i(id))`;
      }

      const loc = survey?.location ?? null;
      const deviceTime = survey?.deviceTime ?? new Date().toISOString();
      const { rows: measured } = await tx.execute<{
        valid: boolean | null;
        sameKind: boolean | null;
        distance: number;
        inside: boolean;
        recent: number;
      }>(sql`
          SELECT CASE WHEN g.shape IS NOT NULL THEN ST_IsValid(g.shape) AND NOT ST_IsEmpty(g.shape) END AS valid,
                 CASE WHEN g.shape IS NOT NULL THEN ST_Dimension(g.shape) =
                   COALESCE((SELECT ST_Dimension(geom) FROM ${featureTable(layerId)} LIMIT 1), ${place.surveyMade ? 2 : null}::int) END AS "sameKind",
                 ST_Distance(g.loc::geography, g.target::geography) AS distance,
                 ST_Intersects(g.loc, g.target) AS inside,
                 -- Counted by when the surveys were filled on the phone, not when they arrived: surveys kept offline
                 -- all morning arrive together and are not "too fast".
                 (SELECT count(*)::int FROM survey.submissions WHERE ${!!survey} AND user_id = ${actor.userId} AND location IS NOT NULL
                     AND device_time > ${deviceTime}::timestamptz - make_interval(secs => ${TOO_FAST.seconds})
                     AND device_time < ${deviceTime}::timestamptz + make_interval(secs => ${TOO_FAST.seconds})) AS recent
            FROM (SELECT ${shape} AS shape, ${target} AS target, ${loc ? point(loc) : sql`NULL::geometry`} AS loc) g`);
      const geo = measured[0]!;
      if (geo.valid === false)
        throw new BadRequestException(
          'The shape crosses itself or is empty. Draw it again',
        );
      if (geo.sameKind === false)
        throw new BadRequestException(
          'The shape must be of the same kind as the plots of this file',
        );
      if (newOnMap) {
        const problem = newPlotProblem(
          await checkNewPlot(
            tx,
            { layerId, surveyMade: place.surveyMade, placeCd: place.schemeCd },
            shape,
          ),
        );
        if (problem) throw new BadRequestException(problem);
      }

      // A change on the web map is saved at once, so one made on a plot that changed since it was opened is refused.
      if (
        !survey &&
        kind !== 'NEW_PLOT' &&
        (dto.baseVersion !== version || staleJoin)
      ) {
        throw new ConflictException(
          'This plot was changed since you opened it. Open it again',
        );
      }
      // A survey is made at the plot: from farther than the form's distance limit (to the plot's shape; 0 inside it) it
      // is refused, not just flagged. The app checks the same before it sends.
      if (survey && geo.distance > form.maxDistanceM) {
        throw new BadRequestException(
          `You are ${Math.round(geo.distance)} m from the plot. A survey can be sent only within ${form.maxDistanceM} m of it: go to the plot and submit again`,
        );
      }
      const flags: Flag[] = [];
      if (survey && loc) {
        // Mock detection is the phone's own word; an accuracy of exactly 0 m is what fake-GPS apps send.
        if (loc.mock || loc.accuracyM === 0) flags.push('MOCK_LOCATION');
        if (loc.accuracyM > form.maxAccuracyM) flags.push('POOR_ACCURACY');
        if (
          clockIsOff({
            deviceMs: Date.parse(deviceTime),
            nowMs: Date.now(),
            sentOffline: !!survey.sentOffline,
            fixMs: loc.fixTime ? Date.parse(loc.fixTime) : null,
          })
        ) {
          flags.push('CLOCK_SKEW');
        }
        if (geo.recent >= TOO_FAST.count) flags.push('TOO_FAST');
        if (photos.some((photo) => photo.far))
          flags.push('PHOTO_LOCATION_MISMATCH');
        if (kind !== 'NEW_PLOT' && (dto.baseVersion !== version || staleJoin))
          flags.push('STALE_BASE');
      }

      const joined =
        kind === 'MERGE'
          ? plots.map((plot) => ({ featureId: plot.id, plotNo: plot.plotNo }))
          : null;
      const reviewOn =
        !!survey &&
        (
          await tx.execute<{ on: boolean }>(
            sql`SELECT survey.review_on(${place.schemeCd}) AS on`,
          )
        ).rows[0]!.on;
      const { rows: inserted } = await tx.execute<{ id: number }>(sql`
        INSERT INTO survey.submissions (client_uuid, kind, layer_id, feature_id, form_id, base_version, resubmits_id, zone_cd, scheme_cd,
               village_id, parent_scheme_cd, visit_no, remarks, changes, plot_no, parts, joined, old_geometry, new_geometry, user_id, role_id,
               session_id, request_id, channel, device_time, map_location, location, gps_accuracy_m, gps_fix_time, is_mock_location,
               distance_m, inside_feature, device_id, app_version, network_type, sent_offline, payload_sha256, flags, status,
               reviewed_at, review_channel)
        SELECT ${dto.clientUuid}::uuid, ${kind}, ${layerId}, ${dto.featureId ?? null}::bigint, ${form.id}, ${dto.baseVersion},
               ${resubmitsId ?? null}::bigint, ${where.zoneCd}, ${place.schemeCd}, ${where.villageId}::bigint, ${where.parentSchemeCd}::int,
               ${visitNo}, ${dto.remarks ?? null}, ${JSON.stringify(stored)}::jsonb, ${dto.plotNo ?? changedPlotNo(stored) ?? plots[0]?.plotNo ?? null},
               ${parts ? JSON.stringify(parts) : null}::jsonb, ${joined ? JSON.stringify(joined) : null}::jsonb, ${oldShape}, ${newShape},
               ${actor.userId}, si.role_id, ${actor.sessionId}::uuid, ${client.requestId}::uuid, COALESCE(si.channel, 'WEB'),
               ${deviceTime}::timestamptz, ${survey ? point(survey.mapLocation) : sql`ST_PointOnSurface(${newShape})`},
               ${loc ? point(loc) : sql`NULL::geometry`}, ${loc?.accuracyM ?? null}::real,
               ${loc?.fixTime ?? null}::timestamptz, ${loc?.mock ?? false}, ${geo.distance}::real, ${geo.inside}::boolean,
               si.device_id, ${survey?.appVersion ?? null}, ${survey?.networkType ?? null}, ${survey?.sentOffline ?? false}, ${payloadSha},
               ${`{${flags.join(',')}}`}::text[], ${reviewOn ? 'SUBMITTED' : 'APPROVED'},
               ${reviewOn ? null : sql`now()`}::timestamptz, ${reviewOn ? null : 'SYSTEM'}
          FROM (SELECT 1) one LEFT JOIN survey.session_info() si ON TRUE
        RETURNING submission_id::int AS id`);
      const id = inserted[0]!.id;
      if (photos.length > 0) {
        const joined = await tx.execute(
          sql`UPDATE survey.photos SET submission_id = ${id} WHERE photo_id = ANY(${`{${photos.map((p) => p.id).join(',')}}`}::bigint[]) AND submission_id IS NULL`,
        );
        if (joined.rowCount !== photos.length)
          throw new ConflictException(
            'A photo was removed before the survey was saved. Take it again',
          );
      }
      for (const featureId of ids) {
        await tx.execute(sql`
          INSERT INTO survey.feature_state (layer_id, feature_id, scheme_cd, status, last_submission_id)
          VALUES (${layerId}, ${featureId}, ${place.schemeCd}, 'SUBMITTED', ${id})
          ON CONFLICT (layer_id, feature_id) DO UPDATE SET status = 'SUBMITTED', last_submission_id = EXCLUDED.last_submission_id`);
      }
      const detail = {
        kind,
        changed: Object.values(stored).filter((change) => change.changed)
          .length,
        shape: kind !== 'EDIT' || !!dto.geometry,
        photos: photos.length,
        flags,
        reviewMode: reviewOn,
        ...(dto.plotNo ? { plotNo: dto.plotNo } : {}),
        ...(parts ? { parts: parts.map((part) => part.no) } : {}),
        ...(joined
          ? { joined: joined.map((plot) => plot.plotNo ?? plot.featureId) }
          : {}),
        ...(resubmitsId ? { resubmits: resubmitsId } : {}),
      };
      // Every plot of a join has the survey in its history.
      for (const featureId of ids.length > 0 ? ids : [null]) {
        await writeLog(tx, client, actor, {
          schemeCd: place.schemeCd,
          layerId,
          featureId,
          submissionId: id,
          event: resubmitsId ? 'RESUBMITTED' : 'SUBMITTED',
          detail,
        });
      }
      if (!reviewOn) {
        await applyApproval(tx, {
          id,
          kind,
          layerId,
          featureId: dto.featureId ?? null,
          schemeCd: place.schemeCd,
          changes: stored,
          joined,
          parts,
        });
        for (const featureId of ids.length > 0 ? ids : [null]) {
          await writeLog(tx, client, actor, {
            schemeCd: place.schemeCd,
            layerId,
            featureId,
            submissionId: id,
            event: 'AUTO_APPROVED',
            system: true,
            detail: { because: survey ? 'REVIEW_MODE_OFF' : 'WEB_MAP' },
          });
        }
      }
      return {
        id,
        status: reviewOn ? 'SUBMITTED' : 'APPROVED',
        flags,
        duplicate: false,
      };
    });
  }

  /** The submissions the caller may see, newest first, with what they may do to each. */
  list(actor: Actor, client: ClientInfo, q: SubmissionQueryDto) {
    const rights = placeRights(this.access.env(client), FILE_PLACES);
    return this.access.tx(actor, client, async (tx) => {
      // Surveys of files the caller may not see on the map are not listed; values hidden from them are neither shown nor searched.
      const masks = await surveyMasks(tx, this.access, client);
      const where: SQL[] = [
        seesRow(actor.userId, 's.user_id'),
        sql`s.layer_id <> ALL(${layerIdList(masks.denied)})`,
      ];
      if (q.status) where.push(sql`s.status = ${q.status}`);
      if (q.schemeCd !== undefined)
        where.push(sql`s.scheme_cd = ${q.schemeCd}`);
      // A village's own file has the village (a negative code) as its place.
      if (q.kind)
        where.push(
          q.kind === 'village' ? sql`s.scheme_cd < 0` : sql`s.scheme_cd > 0`,
        );
      if (q.userId !== undefined) where.push(sql`s.user_id = ${q.userId}`);
      if (q.mine === 'true') where.push(sql`s.user_id = ${actor.userId}`);
      if (q.toReview === 'true') where.push(MAY_REVIEW(actor.userId));
      if (q.flag) where.push(sql`s.flags @> ARRAY[${q.flag}]::text[]`);
      if (q.from) where.push(sql`s.received_at >= ${q.from}::timestamptz`);
      if (q.to) where.push(sql`s.received_at < ${q.to}::timestamptz`);
      const pattern = likeOf(q.q);
      if (pattern !== null) {
        // Values are searched only in files that hide no column from the caller (a search would reveal a hidden value by
        // trial); in the others only the plot number, where it is not hidden. Few surveys holding the words are found first,
        // one index search per part (trigrams on the values, remarks and plot numbers, the user index for names); many are
        // checked on the way down the newest surveys, cheapest part first (see search.ts), each part in a form an index can
        // serve, so the count can gather them through the indexes instead of reading every survey.
        const words = q.q!.trim();
        const number = /^\d{1,15}$/.test(words) ? Number(words) : null;
        // Short words: the numbers exactly and the names, not the values (see SHORT_SEARCH).
        const long = words.length > SHORT_SEARCH;
        const plotNo = plotNoMatch(sql`x.plot_no`, words, pattern);
        const numbered = masks.masked.filter(
          (layerId) => !masks.noNumber.includes(layerId),
        );
        const people = sql`SELECT user_id FROM auth.users WHERE full_name ILIKE ${pattern}`;
        // A scheme by name: its own surveys and the village surveys made in it. A village by name: its surveys.
        const schemes = sql`SELECT h.lvl3_cd FROM master.proj_hier h WHERE h.lvl3_value ILIKE ${pattern}`;
        const villages = sql`SELECT v.village_id FROM gis.villages v WHERE v.name ILIKE ${pattern}`;
        const ids = await foundIds(
          tx,
          [
            ...(number === null ? [] : [sql`SELECT ${number}::bigint`]),
            sql`SELECT x.submission_id FROM survey.submissions x WHERE x.user_id IN (${people})`,
            sql`SELECT x.submission_id FROM survey.submissions x WHERE x.scheme_cd IN (${schemes}) OR x.parent_scheme_cd IN (${schemes})`,
            sql`SELECT x.submission_id FROM survey.submissions x WHERE x.village_id IN (${villages})`,
            sql`SELECT x.submission_id FROM survey.submissions x WHERE x.layer_id = ANY(${layerIdList(numbered)}) AND ${plotNo}`,
            ...(long
              ? [
                  sql`SELECT x.submission_id FROM survey.submissions x WHERE x.remarks ILIKE ${pattern}`,
                  sql`SELECT x.submission_id FROM survey.submissions x WHERE x.changes::text ILIKE ${pattern} AND x.layer_id <> ALL(${layerIdList(masks.masked)})`,
                ]
              : []),
          ],
          SPARSE_VALUES,
        );
        where.push(
          ids !== null
            ? idIn(sql`s.submission_id`, ids)
            : sql`(${number === null ? sql`FALSE` : sql`s.submission_id = ${number}`}
                   OR s.user_id = ANY(ARRAY(${people}))
                   OR s.scheme_cd = ANY(ARRAY(${schemes})) OR s.parent_scheme_cd = ANY(ARRAY(${schemes}))
                   OR s.village_id = ANY(ARRAY(${villages}))
                   OR (s.layer_id = ANY(${layerIdList(numbered)}) AND ${plotNoMatch(sql`s.plot_no`, words, pattern)})
                   ${long ? sql`OR s.remarks ILIKE ${pattern} OR (s.changes::text ILIKE ${pattern} AND s.layer_id <> ALL(${layerIdList(masks.masked)}))` : sql``})`,
        );
      }
      const filter = sql.join(where, sql` AND `);
      const [{ rows }, { rows: total }] = await Promise.all([
        tx.execute<Record<string, unknown> & { layerId: number }>(sql`
          WITH ${rights}
          SELECT s.submission_id::int AS id, s.kind, s.layer_id::int AS "layerId", s.feature_id::float8 AS "featureId", ${PLOT_NO('s')},
                 l.name AS "layerName", d.name AS "fileName", s.status, s.flags, s.channel, s.received_at AS "receivedAt",
                 s.user_id::int AS "userId", u.full_name AS surveyor, s.scheme_cd AS "schemeCd", s.zone_cd AS "zoneCd",
                 s.parent_scheme_cd AS "parentSchemeCd", ${SURVEY_WHERE('s')}, s.reviewed_at AS "reviewedAt", r.full_name AS reviewer,
                 s.review_note AS "reviewNote", s.review_channel AS "reviewChannel", s.distance_m AS "distanceM",
                 (SELECT count(*)::int FROM jsonb_each(s.changes) c WHERE (c.value ->> 'changed')::boolean) AS changed,
                 (SELECT count(*)::int FROM survey.photos p WHERE p.submission_id = s.submission_id) AS photos,
                 s.resubmits_id::int AS "resubmitsId",
                 (${MAY_REVIEW(actor.userId)}) AS "canReview",
                 (s.status = 'RETURNED' AND s.user_id = ${actor.userId}
                    AND NOT EXISTS (SELECT 1 FROM survey.submissions x WHERE x.resubmits_id = s.submission_id)) AS "canResubmit"
            FROM survey.submissions s
            JOIN gis.layers l ON l.layer_id = s.layer_id
            JOIN gis.datasets d ON d.dataset_id = l.dataset_id
            JOIN access a ON a.node = d.scheme_cd
            JOIN auth.users u ON u.user_id = s.user_id
            LEFT JOIN auth.users r ON r.user_id = s.reviewed_by
           WHERE ${filter}
           ORDER BY s.received_at DESC, s.submission_id DESC
           LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`),
        tx.execute<{ n: number }>(sql`
          WITH ${rights}
          SELECT count(*)::int AS n FROM (
            SELECT 1 FROM survey.submissions s
              JOIN gis.layers l ON l.layer_id = s.layer_id JOIN gis.datasets d ON d.dataset_id = l.dataset_id
              JOIN access a ON a.node = d.scheme_cd
             WHERE ${filter} LIMIT ${COUNT_CAP + 1}) capped`),
      ]);
      const shown = rows.map((row) =>
        masks.noNumber.includes(row.layerId) ? { ...row, plotNo: null } : row,
      );
      return {
        rows: shown,
        total: total[0]!.n,
        page: q.page,
        pageSize: q.pageSize,
      };
    });
  }

  /** Everything about one submission, for review: values old and new, shapes, photos, where, device, history. */
  detail(actor: Actor, client: ClientInfo, id: number) {
    return this.access.tx(actor, client, async (tx) => {
      const { rows } = await tx.execute<
        Record<string, unknown> & {
          layerId: number;
          featureId: number | null;
          sessionId: string;
          userId: number;
          status: string;
        }
      >(sql`
        SELECT s.submission_id::int AS id, s.client_uuid AS "clientUuid", s.kind, s.layer_id::int AS "layerId", s.feature_id::float8 AS "featureId", ${PLOT_NO('s')},
               l.name AS "layerName", d.name AS "fileName", f.version AS "formVersion", f.fields AS "formFields", s.base_version AS "baseVersion",
               s.resubmits_id::int AS "resubmitsId", (SELECT x.submission_id::int FROM survey.submissions x WHERE x.resubmits_id = s.submission_id) AS "resubmittedAs",
               s.zone_cd AS "zoneCd", s.scheme_cd AS "schemeCd", s.parent_scheme_cd AS "parentSchemeCd", ${SURVEY_WHERE('s')},
               s.visit_no AS "visitNo", s.remarks, s.changes, s.parts, s.joined,
               ST_AsGeoJSON(s.old_geometry, 7)::jsonb AS "oldGeometry", ST_AsGeoJSON(s.new_geometry, 7)::jsonb AS "newGeometry",
               CASE WHEN ST_Dimension(s.old_geometry) = 2 THEN ST_Area(s.old_geometry::geography) END AS "oldAreaSqM",
               CASE WHEN ST_Dimension(s.new_geometry) = 2 THEN ST_Area(s.new_geometry::geography) END AS "newAreaSqM",
               s.user_id::int AS "userId", u.full_name AS surveyor, ro.role_name AS "roleName", s.session_id AS "sessionId", s.channel,
               s.device_time AS "deviceTime", s.received_at AS "receivedAt", s.clock_skew_s AS "clockSkewS",
               json_build_object('lat', ST_Y(s.map_location), 'lon', ST_X(s.map_location)) AS "mapLocation",
               CASE WHEN s.location IS NOT NULL THEN json_build_object('lat', ST_Y(s.location), 'lon', ST_X(s.location)) END AS location,
               s.gps_accuracy_m AS "accuracyM", s.gps_fix_time AS "fixTime", s.is_mock_location AS mock, s.distance_m AS "distanceM",
               s.inside_feature AS inside, s.app_version AS "appVersion", s.network_type AS "networkType", s.sent_offline AS "sentOffline",
               s.flags, s.status, s.reviewed_at AS "reviewedAt", r.full_name AS reviewer, s.review_note AS "reviewNote",
               s.review_channel AS "reviewChannel", f.max_distance_m::int AS "maxDistanceM",
               sd.device, host(sd.ip_address) AS ip, sd.signed_in_at AS "signedInAt",
               (s.status = 'SUBMITTED' AND s.user_id <> ${actor.userId}
                  AND EXISTS (SELECT 1 FROM survey.scheme_reviewers sr WHERE sr.scheme_cd = s.scheme_cd AND sr.user_id = ${actor.userId})
                  AND (master.authorize('survey.APPROVE', d.scheme_cd, '{}'::jsonb, ${this.access.env(client)}::jsonb)).allowed) AS "canReview",
               d.scheme_cd AS "nodeCd",
               (SELECT COALESCE(array_agg(rv.full_name ORDER BY rv.full_name), '{}') FROM survey.scheme_reviewers sr
                  JOIN auth.users rv ON rv.user_id = sr.user_id WHERE sr.scheme_cd = s.scheme_cd) AS reviewers
          FROM survey.submissions s
          JOIN survey.forms f ON f.form_id = s.form_id
          JOIN gis.layers l ON l.layer_id = s.layer_id
          JOIN gis.datasets d ON d.dataset_id = l.dataset_id
          JOIN auth.users u ON u.user_id = s.user_id
          LEFT JOIN auth.users r ON r.user_id = s.reviewed_by
          LEFT JOIN master.roles ro ON ro.role_id = s.role_id
          LEFT JOIN LATERAL survey.session_device(s.session_id) sd ON TRUE
         WHERE s.submission_id = ${id}`);
      const row = rows[0];
      if (!row) throw new NotFoundException('Survey not found');
      if (
        !(await mayRead(
          this.access,
          tx,
          client,
          actor,
          row['nodeCd'] as number,
          row.userId,
        ))
      )
        throw new NotFoundException('Survey not found');
      // The file must be one the caller may see on the map; the columns hidden from them there stay hidden here.
      const hidden = (
        await layerMasks(tx, this.access, client, [row.layerId])
      ).get(row.layerId);
      if (!hidden) throw new NotFoundException('Survey not found');
      const approver = (
        await this.access.decideAt(
          tx,
          client,
          'survey.APPROVE',
          row['nodeCd'] as number,
        )
      ).allowed;
      const { rows: photos } = await tx.execute(sql`
        SELECT photo_id::int AS id, field_key AS "fieldKey", taken_at AS "takenAt", size_bytes AS size, sha256, bearing_deg AS bearing,
               CASE WHEN capture_location IS NOT NULL THEN json_build_object('lat', ST_Y(capture_location), 'lon', ST_X(capture_location)) END AS location
          FROM survey.photos WHERE submission_id = ${id} ORDER BY field_key, photo_id`);
      const plot =
        row.featureId === null
          ? null
          : await this.plotGeometry(tx, row.layerId, row.featureId);
      // The plot's history: a surveyor sees only the entries of her own surveys of it (as on the plot's page).
      const { rows: history } = await tx.execute(sql`
        SELECT l.log_id::int AS id, l.occurred_at AS at, l.event, l.submission_id::int AS "submissionId", u.full_name AS who,
               l.channel, l.reason, l.detail
          FROM survey.log l LEFT JOIN auth.users u ON u.user_id = l.user_id
         WHERE ${row.featureId === null ? sql`l.submission_id = ${id}` : sql`l.layer_id = ${row.layerId} AND l.feature_id = ${row.featureId}`}
           AND (${approver} OR l.submission_id IN (SELECT x.submission_id FROM survey.submissions x WHERE x.user_id = ${actor.userId}))
         ORDER BY l.log_id`);
      // Every question of the form, each reading the file's own column (see fieldsOfFile); a column hidden from the person stays hidden.
      const attributes = await fileAttributes(tx, row.layerId);
      const shows = (property: string) => !hidden.includes(property);
      const keep = (changes: Record<string, Change> | null) =>
        changes &&
        Object.fromEntries(
          Object.entries(changes).filter(([, change]) =>
            shows(change.property),
          ),
        );
      const { nodeCd: _node, sessionId: _session, ...rest } = row;
      rest['changes'] = keep(row['changes'] as Record<string, Change>);
      rest['formFields'] = fieldsOfFile(
        row['formFields'] as FormField[],
        attributes,
      ).filter((field) => shows(propertyOf(field)));
      const hidesNo = hidesPlotNo(hidden);
      if (Array.isArray(row['parts'])) {
        rest['parts'] = (
          row['parts'] as { no?: string; changes?: Record<string, Change> }[]
        ).map((part) => ({
          ...part,
          ...(part.changes ? { changes: keep(part.changes) } : {}),
          ...(hidesNo ? { no: null } : {}),
        }));
      }
      if (hidesNo) {
        rest['plotNo'] = null;
        if (Array.isArray(row['joined']))
          rest['joined'] = (row['joined'] as object[]).map((plot) => ({
            ...plot,
            plotNo: null,
          }));
      }
      return {
        ...rest,
        photos,
        plotGeometry: plot,
        history: hidesNo ? withoutPlotNumbers(history) : history,
      };
    });
  }

  /** The plot's shape now. A replaced or deleted file has no feature table any more: then only an approved shape is left. */
  private async plotGeometry(
    tx: Pick<Tx, 'execute'>,
    layerId: number,
    featureId: number,
  ) {
    const { rows: table } = await tx.execute<{ exists: boolean }>(
      sql`SELECT to_regclass(${`gis.f_${layerId}`}) IS NOT NULL AS exists`,
    );
    const imported = table[0]!.exists
      ? sql`(SELECT f.geom FROM ${featureTable(layerId)} f WHERE f.feature_id = ${featureId})`
      : sql`NULL::geometry`;
    const { rows } = await tx.execute<{ geometry: unknown }>(sql`
      SELECT ST_AsGeoJSON(COALESCE(s.current_geometry, ${imported}), 7)::jsonb AS geometry
        FROM (SELECT 1) one LEFT JOIN survey.feature_state s ON s.layer_id = ${layerId} AND s.feature_id = ${featureId}`);
    return rows[0]?.geometry ?? null;
  }

  /**
   * A plot as the survey form opens it: current values (approved over imported), version, status, its photos and history.
   * The file must be one the caller may see on the map; the columns hidden from them there are left out, and a hidden plot
   * number is left out everywhere (values, lineage, history).
   */
  plot(actor: Actor, client: ClientInfo, layerId: number, featureId: number) {
    return this.access.tx(
      actor,
      client,
      async (tx) =>
        (await this.plotIn(tx, actor, client, layerId, featureId)).plot,
    );
  }

  /** The plot as plot() answers it, and the columns hidden from the caller in its file. */
  async plotIn(
    tx: Tx,
    actor: Actor,
    client: ClientInfo,
    layerId: number,
    featureId: number,
  ) {
    const place = await layerPlace(tx, layerId);
    const decision = await this.access.decideAt(
      tx,
      client,
      'survey.VIEW',
      place.nodeCd,
    );
    if (!place.live || !decision.allowed)
      throw new NotFoundException('Plot not found');
    const hidden = await fileView(tx, this.access, client, layerId);
    const hidesNo = hidesPlotNo(hidden);
    // A surveyor sees her own photos and history of the plot; someone who may approve here sees everyone's.
    const approver = (
      await this.access.decideAt(tx, client, 'survey.APPROVE', place.nodeCd)
    ).allowed;
    const { rows } = await tx.execute<
      Record<string, unknown> & {
        found: boolean;
        values: Record<string, unknown>;
      }
    >(sql`
      SELECT (f.feature_id IS NOT NULL OR s.current_geometry IS NOT NULL) AS found,
             COALESCE(s.current_values, f.properties, '{}'::jsonb) AS values, COALESCE(s.version, 0) AS version,
             -- A plot only changed on the web map (a new, divided or joined plot: approved, but no survey with a location)
             -- is not surveyed yet.
             CASE WHEN s.status = 'APPROVED' AND s.last_surveyed_id IS NULL THEN 'PENDING' ELSE COALESCE(s.status, 'PENDING') END AS status,
             s.last_submission_id::int AS "lastSubmissionId",
             ST_AsGeoJSON(COALESCE(s.current_geometry, f.geom), 7)::jsonb AS geometry,
             CASE WHEN ST_Dimension(COALESCE(s.current_geometry, f.geom)) = 2 THEN ST_Area(COALESCE(s.current_geometry, f.geom)::geography) END AS "areaSqM",
             (SELECT json_build_object('lat', ST_Y(c), 'lon', ST_X(c)) FROM ST_PointOnSurface(COALESCE(s.current_geometry, f.geom)) c) AS center,
             (SELECT x.submission_id::int FROM survey.submissions x WHERE x.layer_id = ${layerId} AND x.feature_id = ${featureId}
                 AND x.status = 'RETURNED' AND x.user_id = ${actor.userId}
                 AND NOT EXISTS (SELECT 1 FROM survey.submissions y WHERE y.resubmits_id = x.submission_id)
               ORDER BY x.submission_id DESC LIMIT 1) AS "returnedToMe",
             -- The visit a new survey of this plot would be (the server decides it again at Submit).
             ${visitsOf(layerId, featureId)} + 1 AS "nextVisitNo"
        FROM (SELECT 1) one
        LEFT JOIN ${featureTable(layerId)} f ON f.feature_id = ${featureId}
        LEFT JOIN survey.feature_state s ON s.layer_id = ${layerId} AND s.feature_id = ${featureId}`);
    if (!rows[0]?.found) throw new NotFoundException('Plot not found');
    const { rows: photos } = await tx.execute(sql`
      SELECT p.photo_id::int AS id, p.field_key AS "fieldKey", p.taken_at AS "takenAt", p.submission_id::int AS "submissionId", s.status
        FROM survey.photos p JOIN survey.submissions s ON s.submission_id = p.submission_id
       WHERE p.layer_id = ${layerId} AND p.feature_id = ${featureId} AND (${approver} OR s.user_id = ${actor.userId})
       ORDER BY p.photo_id DESC LIMIT 200`);
    const { rows: history } = await tx.execute(sql`
      SELECT l.occurred_at AS at, l.event, l.submission_id::int AS "submissionId", u.full_name AS who, l.channel, l.reason, l.detail
        FROM survey.log l LEFT JOIN auth.users u ON u.user_id = l.user_id
       WHERE l.layer_id = ${layerId} AND l.feature_id = ${featureId}
         AND (${approver} OR l.submission_id IN (SELECT x.submission_id FROM survey.submissions x
                                                  WHERE x.layer_id = ${layerId} AND x.feature_id = ${featureId} AND x.user_id = ${actor.userId}))
       ORDER BY l.log_id DESC LIMIT 200`);
    const { found: _found, ...plot } = rows[0];
    const values = Object.fromEntries(
      Object.entries(plot.values).filter(
        ([name]) =>
          !hidden.includes(name) &&
          !(hidesNo && PLOT_NO_KEYS.includes(name.toLowerCase())),
      ),
    );
    const lineage = await plotLineage(tx, layerId, featureId);
    return {
      hidden,
      plot: {
        layerId,
        featureId,
        fileName: place.datasetName,
        schemeCd: place.schemeCd,
        /** The form this plot is surveyed with: SCHEME, or VILLAGE for a village's own file. */
        formType: formTypeOf(place.schemeCd),
        ...(await plotPlace(tx, place)),
        ...plot,
        values,
        /** The form shows a FILE field only when this file has its attribute (null: every field). */
        fileAttributes: await fileAttributes(tx, layerId),
        lineage: hidesNo ? lineageWithoutNumbers(lineage) : lineage,
        photos,
        history: hidesNo ? withoutPlotNumbers(history) : history,
      },
    };
  }

  /** Approve, return or reject: once, by someone other than the surveyor, at the plot's place. The first decision wins. */
  review(actor: Actor, client: ClientInfo, id: number, dto: ReviewDto) {
    const note = dto.note?.trim() || null;
    if (dto.decision !== 'APPROVE' && !note) {
      throw new BadRequestException(
        'Give the reason, so the surveyor knows what to do',
      );
    }
    const status = {
      APPROVE: 'APPROVED',
      RETURN: 'RETURNED',
      REJECT: 'REJECTED',
    }[dto.decision];
    const event: SurveyEvent = (
      {
        APPROVE: 'REVIEW_APPROVED',
        RETURN: 'REVIEW_RETURNED',
        REJECT: 'REVIEW_REJECTED',
      } as const
    )[dto.decision];
    return this.access.tx(actor, client, async (tx) => {
      const { rows: found } = await tx.execute<{
        layerId: number;
        schemeCd: number;
      }>(sql`
        SELECT layer_id::int AS "layerId", scheme_cd AS "schemeCd" FROM survey.submissions WHERE submission_id = ${id}`);
      if (!found[0]) throw new NotFoundException('Survey not found');
      const place = await layerPlace(tx, found[0].layerId);
      if (
        !(await this.access.decideAt(tx, client, 'survey.VIEW', place.nodeCd))
          .allowed
      )
        throw new NotFoundException('Survey not found');
      // The file must be one the caller may see on the map, as for the survey's page.
      if (
        !(await layerMasks(tx, this.access, client, [found[0].layerId])).get(
          found[0].layerId,
        )
      )
        throw new NotFoundException('Survey not found');
      await this.require(tx, client, 'survey.APPROVE', place);
      await lockScheme(tx, found[0].schemeCd);
      // Holding the permission is not enough: only the people listed for the scheme (Configuration) decide its surveys. Read
      // under the scheme's lock, so a reviewer taken off meanwhile decides nothing.
      const { rows: listed } = await tx.execute(sql`
        SELECT 1 FROM survey.scheme_reviewers WHERE scheme_cd = ${found[0].schemeCd} AND user_id = ${actor.userId}`);
      if (listed.length === 0)
        throw new ForbiddenException('You are not a reviewer for this scheme');
      const { rows } = await tx.execute<
        Approvable & {
          status: string;
          userId: number;
          reviewer: string | null;
          gone: boolean;
          surveyor: string;
          surveyedAt: string;
        } & Record<string, unknown>
      >(sql`
        SELECT s.submission_id::int AS id, s.kind, s.layer_id::int AS "layerId", s.feature_id::float8 AS "featureId",
               s.scheme_cd AS "schemeCd", s.changes, s.joined, s.parts, s.status, s.user_id::int AS "userId", r.full_name AS reviewer,
               (SELECT u.full_name FROM auth.users u WHERE u.user_id = s.user_id) AS surveyor, s.received_at AS "surveyedAt",
               EXISTS (SELECT 1 FROM survey.feature_state g WHERE g.layer_id = s.layer_id AND g.gone_submission_id IS NOT NULL
                          AND (g.feature_id = s.feature_id
                               OR g.feature_id IN (SELECT (j ->> 'featureId')::bigint FROM jsonb_array_elements(s.joined) j))) AS gone
          FROM survey.submissions s LEFT JOIN auth.users r ON r.user_id = s.reviewed_by
         WHERE s.submission_id = ${id} FOR UPDATE OF s`);
      const s = rows[0]!;
      if (s.status !== 'SUBMITTED') {
        throw new ConflictException(
          `Already ${s.status.toLowerCase()}${s.reviewer ? ` by ${s.reviewer}` : ' automatically'}`,
        );
      }
      if (s.userId === actor.userId)
        throw new ForbiddenException('You cannot review your own survey');
      if (status === 'APPROVED' && !place.live) {
        throw new ConflictException(
          'This GIS file is no longer on the map: the survey can only be returned or rejected',
        );
      }
      if (status === 'APPROVED' && s.gone) {
        throw new ConflictException(
          'This plot was merged into another meanwhile: the survey can only be returned or rejected',
        );
      }
      await tx.execute(sql`
        UPDATE survey.submissions SET status = ${status}, reviewed_by = ${actor.userId}, reviewed_at = now(), review_note = ${note},
               review_channel = (SELECT COALESCE(si.channel, 'WEB') FROM (SELECT 1) one LEFT JOIN survey.session_info() si ON TRUE)
         WHERE submission_id = ${id}`);
      if (status === 'APPROVED') {
        await applyApproval(tx, s);
      } else if (s.kind !== 'NEW_PLOT') {
        await tx.execute(sql`UPDATE survey.feature_state fs SET status = ${plotStatus(status)}
                              WHERE fs.layer_id = ${s.layerId} AND fs.feature_id = ANY(${bigints(plotsOf(s))})`);
      }
      // Every plot of a join has the decision in its history.
      for (const featureId of s.kind === 'NEW_PLOT' ? [null] : plotsOf(s)) {
        // Who surveyed and when (the log row itself says who decided and when).
        await writeLog(tx, client, actor, {
          event,
          schemeCd: s.schemeCd,
          layerId: s.layerId,
          featureId,
          submissionId: id,
          reason: note,
          detail: {
            surveyorId: s.userId,
            surveyor: s.surveyor,
            surveyedAt: s.surveyedAt,
          },
        });
      }
      return { id, status };
    });
  }
}
