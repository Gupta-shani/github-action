import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import type { ClientInfo } from '../auth/decorators/client-info.js';
import type { Actor } from '../auth/services/admin-transaction.service.js';
import type { Tx } from '../auth/services/auth-audit.service.js';
import type {
  GisAccess,
  SurveyPermission,
} from '../gis/services/gis-access.service.js';
import { featureTable } from '../gis/services/layers.service.js';
import { defaultStyle } from '../gis/utils/style.js';
import type { FormType } from './dto/survey.dto.js';
import type { FormField } from './form-rules.js';

/**
 * Ids of plots made by a survey: far above any imported feature id, still exact in JavaScript. Not negative: vector tiles
 * carry only non-negative ids (PostGIS drops a negative one), and the maps select a plot by its tile id. A survey makes up to
 * 10 plots (a divide), numbered DRAWN_PLOT_BASE + submission_id × 100 + n: n = 0 for a new or joined plot, 1… for sub-plots.
 */
export const DRAWN_PLOT_BASE = 1_000_000_000_000;

/** The form a place is surveyed with: a village (negative place) has the village form, everything else the scheme form. */
export const formTypeOf = (placeCd: number): FormType =>
  placeCd < 0 ? 'VILLAGE' : 'SCHEME';

/** The fields of the published form of this type (none before it is published). */
export async function publishedFields(
  tx: Pick<Tx, 'execute'>,
  type: FormType,
): Promise<FormField[]> {
  const { rows } = await tx.execute<{ fields: FormField[] }>(sql`
    SELECT fields FROM survey.forms WHERE survey_type = ${type} AND status = 'PUBLISHED'`);
  return rows[0]?.fields ?? [];
}

/** Where a layer's file lies: the file's own place (for access), its zone, and its scheme (level 3, for reviewer mode). */
export interface LayerPlace {
  layerId: number;
  live: boolean;
  nodeCd: number;
  zoneCd: number | null;
  schemeCd: number;
  schemeName: string | null;
  zoneName: string | null;
  datasetName: string;
  /** The scheme's "Surveyor-added plots" layer (made by the survey, no uploaded file behind it). */
  surveyMade: boolean;
}

/** The scheme (level 3) a node lies in, or the node itself when it has no scheme above it (a village is its own place). */
const schemeOf = (
  node: string,
) => `COALESCE((SELECT h.lvl3_cd FROM master.proj_hier h
                      WHERE ${node} IN (h.lvl3_cd, h.lvl4_cd, h.lvl5_cd, h.lvl6_cd, h.lvl7_cd, h.leaf_cd) AND h.lvl3_cd IS NOT NULL
                      LIMIT 1), ${node})`;
export const SCHEME_OF = (node: string) => sql.raw(schemeOf(node));

/** Names of a zone and a place (a scheme, or a village: negative code), for a query with those codes in scope. */
export const PLACE_NAMES = (zone: string, scheme: string) =>
  sql.raw(`(SELECT h.lvl2_value FROM master.proj_hier h WHERE h.lvl2_cd = ${zone} LIMIT 1) AS "zoneName",
           master.place_name(${scheme}) AS "schemeName"`);

/** A scheme a village lies in: one of whose files covers it. */
export interface VillageScheme {
  schemeCd: number;
  name: string | null;
  zoneCd: number | null;
  zoneName: string | null;
}

/** The schemes a village (by its id) lies in, as a JSON array of VillageScheme (lowest code first; [] for none). */
export const VILLAGE_SCHEMES = (villageId: string) =>
  sql.raw(`COALESCE((
  SELECT json_agg(json_build_object('schemeCd', vs.cd, 'name', master.place_name(vs.cd), 'zoneCd', vs.zone,
                                    'zoneName', (SELECT h.lvl2_value FROM master.proj_hier h WHERE h.lvl2_cd = vs.zone LIMIT 1)) ORDER BY vs.cd)
    FROM (SELECT x.cd, (SELECT h.lvl2_cd FROM master.proj_hier h WHERE h.lvl3_cd = x.cd LIMIT 1) AS zone
            FROM (SELECT DISTINCT ${schemeOf('vd.scheme_cd')} AS cd FROM gis.dataset_villages vdv
                    JOIN gis.datasets vd ON vd.dataset_id = vdv.dataset_id AND vd.status <> 'DELETED' AND vd.scheme_cd > 0
                   WHERE vdv.village_id = ${villageId}) x) vs), '[]'::json)`);

/**
 * Where a survey was made, for a query with the submission `s` in scope: its type (SCHEME or VILLAGE), zone and scheme (of a
 * village survey: the scheme the surveyor had open), and village (a village survey only).
 */
export const SURVEY_WHERE = (s: string) =>
  sql.raw(`${s}.survey_type AS "surveyType",
  (SELECT h.lvl2_value FROM master.proj_hier h WHERE h.lvl2_cd = ${s}.zone_cd LIMIT 1) AS "zoneName",
  CASE WHEN ${s}.scheme_cd > 0 THEN master.place_name(${s}.scheme_cd) WHEN ${s}.parent_scheme_cd IS NOT NULL THEN master.place_name(${s}.parent_scheme_cd) END AS "schemeName",
  (SELECT vn.name FROM gis.villages vn WHERE vn.village_id = ${s}.village_id) AS "villageName"`);

/** Attribute names that hold a plot's number (Plot_No in any case), lower case. */
export const PLOT_NO_KEYS = ['plot_no', 'plotno', 'plot no'];
export const PLOT_NO_NAMES = `(${PLOT_NO_KEYS.map((key) => `'${key}'`).join(', ')})`;

/** A plot number as stored: trimmed, 1 to 40 characters; anything else is no number. */
export function plotNumber(value: unknown): string | null {
  const text =
    typeof value === 'string' || typeof value === 'number'
      ? String(value).trim()
      : '';
  return text.length >= 1 && text.length <= 40 ? text : null;
}

/** The new plot number a survey gives by changing the plot's Plot_No-like attribute, if it does. */
export function changedPlotNo(
  changes: Record<string, { property: string; new: unknown; changed: boolean }>,
): string | null {
  const change = Object.values(changes).find(
    (c) => c.changed && PLOT_NO_KEYS.includes(c.property.toLowerCase()),
  );
  return change ? plotNumber(change.new) : null;
}

/**
 * The plot's number as people know it, for a query with a submission `s` in scope: recorded with the survey (typed for a
 * new or joined plot, else the plot's own Plot_No), else the file's Plot_No as the form recorded it; null without either.
 */
export const PLOT_NO = (s: string) =>
  sql.raw(`COALESCE(${s}.plot_no, (SELECT COALESCE(c.value ->> 'new', c.value ->> 'old') FROM jsonb_each(${s}.changes) c
            WHERE lower(c.value ->> 'property') IN ${PLOT_NO_NAMES} LIMIT 1)) AS "plotNo"`);

/**
 * A plot's number in its values (Plot_No in any case), for a query with a jsonb `values` expression. A blank number, or one
 * longer than a typed number may be (40), counts as none: the plot is then named by its id.
 */
export const plotNoOf = (values: string) =>
  sql.raw(`(SELECT NULLIF(btrim(e.value #>> '{}'), '') FROM jsonb_each(${values}) e
             WHERE lower(e.key) IN ${PLOT_NO_NAMES} AND char_length(btrim(e.value #>> '{}')) <= 40 LIMIT 1)`);

/**
 * A plot's number read straight from the layer's plot number attribute (fast on a whole file, unlike plotNoOf, which
 * looks through every attribute): the same rules, blank or longer than 40 characters is no number.
 */
export const plotNoAt = (values: string, key: string): SQL => {
  // A plain expression, not a sub-select: the database would run a sub-select again for every row and every use.
  const no = sql`btrim(${sql.raw(values)} ->> ${key}::text)`;
  return sql`(CASE WHEN char_length(${no}) BETWEEN 1 AND 40 THEN ${no} END)`;
};

/**
 * The attribute a layer keeps plot numbers in: its own Plot_No-like attribute, else "Plot_No". A new, joined or cut plot
 * writes its number there, so the map, the attribute table and exports show it like any imported plot's number.
 */
export async function plotNoKey(
  tx: Pick<Tx, 'execute'>,
  layerId: number,
): Promise<string> {
  const { rows } = await tx.execute<{ name: string | null }>(sql`
    SELECT (SELECT a ->> 'name' FROM jsonb_array_elements(l.attributes) a WHERE lower(a ->> 'name') IN ${sql.raw(PLOT_NO_NAMES)} LIMIT 1) AS name
      FROM gis.layers l WHERE l.layer_id = ${layerId}`);
  return rows[0]?.name ?? 'Plot_No';
}

/**
 * Which of these numbers (any case) are used in the file: by a plot on the map other than `except`, or by a survey still
 * waiting for review that gives a plot that number (a new or joined plot, a divide's parts, a changed number). A plot's
 * own waiting surveys are left out for it: they change the same plot.
 */
export async function usedPlotNumbers(
  tx: Pick<Tx, 'execute'>,
  layerId: number,
  except: number[],
  numbers: string[],
): Promise<string[]> {
  if (numbers.length === 0) return [];
  const lower = JSON.stringify(numbers.map((no) => no.toLowerCase()));
  const key = await plotNoKey(tx, layerId);
  const no = plotNoAt('f.properties', key);
  const others = sql`${`{${except.join(',')}}`}::bigint[]`;
  // Exactly the expression of the layer's plot number index (gis.layer_table_index 'plotno'), so the index finds the rows.
  const { rows } = await tx.execute<{ no: string }>(sql`
    SELECT ${no} AS no FROM ${featureTable(layerId, true)} f
     WHERE f.feature_id <> ALL(${others}) AND ${no} IS NOT NULL
       AND lower(btrim(f.properties ->> ${key}::text)) = ANY(ARRAY(SELECT jsonb_array_elements_text(${lower}::jsonb)))
    UNION
    SELECT n.no FROM survey.submissions s
     CROSS JOIN LATERAL (SELECT s.plot_no AS no WHERE s.kind <> 'EDIT' OR s.feature_id <> ALL(${others})
                         UNION ALL SELECT p ->> 'no' FROM jsonb_array_elements(COALESCE(s.parts, '[]'::jsonb)) p) n
     WHERE s.layer_id = ${layerId} AND s.status = 'SUBMITTED' AND lower(n.no) IN (SELECT jsonb_array_elements_text(${lower}::jsonb))`);
  return rows.map((row) => row.no);
}

/**
 * Where a survey or its photo goes, once the person may survey there (or change plots on the web map: `permission`): the plot's file, or for a new plot outside every
 * file the scheme's "Surveyor-added plots" layer (made on first use). 400 when the code is not a scheme, 404 for a file
 * no longer on the map, 403 naming the rule that refused it.
 */
export async function surveyPlace(
  tx: Tx,
  access: GisAccess,
  client: ClientInfo,
  actor: Actor,
  target: { layerId?: number | undefined; schemeCd?: number | undefined },
  permission: SurveyPermission = 'survey.CREATE',
): Promise<LayerPlace> {
  let layerId = target.layerId;
  if (layerId === undefined) {
    const { rows } = await tx.execute<{ place: boolean }>(
      sql`SELECT EXISTS (SELECT 1 FROM gis.places WHERE place_cd = ${target.schemeCd!}) AS place`,
    );
    if (!rows[0]!.place)
      throw new BadRequestException('schemeCd is not a scheme or a village');
    // Allowed in the scheme before anything is made there.
    await allowed(tx, access, client, permission, target.schemeCd!);
    layerId = await schemePlotsLayer(tx, target.schemeCd!, actor.userId);
  }
  const place = await layerPlace(tx, layerId);
  if (!place.live)
    throw new NotFoundException('This GIS file is no longer on the map');
  await allowed(tx, access, client, permission, place.nodeCd);
  return place;
}

async function allowed(
  tx: Tx,
  access: GisAccess,
  client: ClientInfo,
  permission: SurveyPermission,
  nodeCd: number,
): Promise<void> {
  const decision = await access.decideAt(tx, client, permission, nodeCd);
  if (!decision.allowed)
    throw new ForbiddenException(await access.refusalMessage(tx, decision));
}

/** The scheme's "Surveyor-added plots" layer (plots drawn where no file covers the ground), made on first use. */
async function schemePlotsLayer(
  tx: Pick<Tx, 'execute'>,
  schemeCd: number,
  userId: number,
): Promise<number> {
  const { rows } = await tx.execute<{ id: number }>(
    sql`SELECT survey.scheme_plots_layer(${schemeCd}, ${userId})::int AS id`,
  );
  const id = rows[0]!.id;
  // A new layer gets the same default look as an imported one, so the map can draw it.
  await tx.execute(sql`UPDATE gis.layers SET style = ${JSON.stringify(defaultStyle('POLYGON', id))}::jsonb
                        WHERE layer_id = ${id} AND style = '{}'::jsonb`);
  return id;
}

export async function layerPlace(
  tx: Pick<Tx, 'execute'>,
  layerId: number,
): Promise<LayerPlace> {
  const { rows } = await tx.execute<LayerPlace & Record<string, unknown>>(sql`
    SELECT l.layer_id::int AS "layerId", l.is_live AND d.status <> 'DELETED' AS live, d.scheme_cd AS "nodeCd", d.zone_cd AS "zoneCd",
           p.scheme_cd AS "schemeCd", d.name AS "datasetName", ${PLACE_NAMES('d.zone_cd', 'p.scheme_cd')},
           l.source_layer = 'survey' AS "surveyMade"
      FROM gis.layers l
      JOIN gis.datasets d ON d.dataset_id = l.dataset_id
     CROSS JOIN LATERAL (SELECT ${SCHEME_OF('d.scheme_cd')} AS scheme_cd) p
     WHERE l.layer_id = ${layerId}`);
  if (!rows[0]) {
    throw new NotFoundException('Layer not found');
  }
  return rows[0];
}

/**
 * Where a survey of this place is recorded: a scheme survey has its file's zone and no village; a village survey its
 * village, and the scheme the surveyor had open (`parent`, which must have a file in that village) with its zone, or the
 * village's only scheme when none is named. 400 for a scheme named that has no file in the village, or named for a scheme survey.
 */
export async function surveyedIn(
  tx: Pick<Tx, 'execute'>,
  place: LayerPlace,
  parent: number | undefined,
) {
  if (place.schemeCd > 0) {
    if (parent !== undefined)
      throw new BadRequestException(
        'Only a village survey names the scheme it was made in (parentSchemeCd)',
      );
    return { zoneCd: place.zoneCd, villageId: null, parentSchemeCd: null };
  }
  const { rows } = await tx.execute<{
    schemeCd: number;
    zoneCd: number | null;
  }>(sql`
    SELECT s.cd AS "schemeCd", (SELECT h.lvl2_cd FROM master.proj_hier h WHERE h.lvl3_cd = s.cd LIMIT 1) AS "zoneCd"
      FROM (SELECT DISTINCT ${SCHEME_OF('d.scheme_cd')} AS cd FROM gis.dataset_villages dv
              JOIN gis.datasets d ON d.dataset_id = dv.dataset_id AND d.status <> 'DELETED' AND d.scheme_cd > 0
             WHERE dv.village_id = ${-place.schemeCd}) s
     ORDER BY s.cd`);
  const scheme =
    parent === undefined
      ? rows.length === 1
        ? rows[0]
        : undefined
      : rows.find((row) => row.schemeCd === parent);
  if (parent !== undefined && !scheme)
    throw new BadRequestException(
      'This village has no file in the scheme named (parentSchemeCd)',
    );
  return {
    zoneCd: scheme?.zoneCd ?? null,
    villageId: -place.schemeCd,
    parentSchemeCd: scheme?.schemeCd ?? null,
  };
}

/** Plots are changed on the map only from a web session (the app sends surveys): 403 for any other. */
export async function requireWebSession(
  tx: Pick<Tx, 'execute'>,
): Promise<void> {
  const { rows } = await tx.execute<{ channel: string }>(
    sql`SELECT channel FROM survey.session_info()`,
  );
  if (rows[0]?.channel !== 'WEB')
    throw new ForbiddenException(
      'Plots are changed on the map from the web portal',
    );
}

/** One writer at a time per scheme: submissions, reviews and reviewer-mode switches of a scheme never interleave. */
export async function lockScheme(
  tx: Pick<Tx, 'execute'>,
  schemeCd: number,
): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext('survey-scheme'), ${schemeCd})`,
  );
}

/**
 * What the session may do at each place, worked out once per place and not once per row (the decision is a function call):
 * `WITH ${placeRights(env, places)}` then `JOIN access a ON a.node = <the file's place>`. `places` selects the place codes.
 */
export const placeRights = (
  env: string,
  places: SQL,
): SQL => sql`access AS MATERIALIZED (
  SELECT n.node, (master.authorize('survey.VIEW', n.node, '{}'::jsonb, ${env}::jsonb)).allowed AS can_view,
         (master.authorize('survey.APPROVE', n.node, '{}'::jsonb, ${env}::jsonb)).allowed AS can_approve,
         (master.authorize('survey.EXPORT', n.node, '{}'::jsonb, ${env}::jsonb)).allowed AS can_export
    FROM (${places}) n(node))`;

/** A list counts its rows only up to this many (then it says "more than"): an exact count of a year of surveys is slow. */
export const COUNT_CAP = 10_000;

/** The places of the files on the map. */
export const FILE_PLACES = sql`SELECT DISTINCT scheme_cd FROM gis.datasets WHERE status <> 'DELETED'`;

/** A surveyor sees her own surveys; someone who may approve at the place sees every survey there. */
export const seesRow = (userId: number, owner: string): SQL =>
  sql`a.can_view AND (a.can_approve OR ${sql.raw(owner)} = ${userId})`;

/** The same rule for one survey: may this person read what `ownerId` surveyed at `nodeCd`? */
export async function mayRead(
  access: GisAccess,
  tx: Tx,
  client: ClientInfo,
  actor: Actor,
  nodeCd: number,
  ownerId: number | null,
): Promise<boolean> {
  if (!(await access.decideAt(tx, client, 'survey.VIEW', nodeCd)).allowed)
    return false;
  return (
    ownerId === actor.userId ||
    (await access.decideAt(tx, client, 'survey.APPROVE', nodeCd)).allowed
  );
}
