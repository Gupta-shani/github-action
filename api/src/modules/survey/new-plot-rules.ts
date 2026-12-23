import { type SQL, sql } from 'drizzle-orm';
import type { Tx } from '../auth/services/auth-audit.service.js';
import { featureTable } from '../gis/services/layers.service.js';
import { SCHEME_OF, plotNoOf } from './survey-place.js';

/**
 * What a new plot drawn on the web map must meet (the app's new plots are not held to these: the surveyor stands at the
 * plot). Areas in m², lengths in metres. Overlap and "outside" allow a hair's breadth, so a corner snapped onto a
 * neighbour's border is not refused for the rounding of its coordinates.
 */
export const NEW_PLOT_RULES = {
  minAreaSqM: 1,
  minWidthM: 0.5,
  thinSqM: 0.5,
  overlapSqM: 0.1,
  outsideSqM: 0.1,
  touchM: 0.5,
};
/** How tightly a file's outline follows its plots (PostGIS ST_ConcaveHull: 1 = convex hull). */
const OUTLINE_CONCAVITY = 0.3;
/** The most overlapping plots named back. */
const MAX_OVERLAPS = 20;

/** Where the new plot goes: a file's layer, or the place's "Surveyor-added plots" (layerId null until its first plot). */
export interface NewPlotTarget {
  layerId: number | null;
  surveyMade: boolean;
  /** The scheme (or village: negative) the file lies in. */
  placeCd: number;
}

export interface NewPlotCheck {
  areaSqM: number;
  perimeterM: number;
  /** The sides do not cross and it is one or more polygons. */
  valid: boolean;
  tooSmall: boolean;
  /** Part of it is narrower than minWidthM. */
  thin: boolean;
  overlaps: {
    layerId: number;
    featureId: number;
    plotNo: string | null;
    areaSqM: number;
    geometry: unknown;
  }[];
  /** The part outside the outline of its file (a file's plot only), or null. */
  outside: { areaSqM: number; geometry: unknown } | null;
  /** A plot outside every file that touches no file of its place. */
  away: boolean;
}

/**
 * The plots of a layer as they stand (an approved shape over the imported one, plots a survey made, none taken away) whose
 * box meets `box` (EPSG:3857), found through the spatial indexes: layer_id, feature_id, geom, vals.
 */
export function currentPlots(layerId: number, box: SQL): SQL {
  const table = featureTable(layerId);
  const near = (column: string) => sql`${sql.raw(column)} && ${box}`;
  return sql`
    SELECT ${layerId}::int AS layer_id, x.id AS feature_id, COALESCE(s.current_geometry, f.geom) AS geom,
           COALESCE(s.current_values, f.properties, '{}'::jsonb) AS vals
      FROM (SELECT feature_id AS id FROM ${table} WHERE ${near('geom_3857')}
            UNION SELECT feature_id FROM survey.feature_state
                   WHERE layer_id = ${layerId} AND current_geometry IS NOT NULL AND ${near('current_geom_3857')}) x
      LEFT JOIN ${table} f ON f.feature_id = x.id
      LEFT JOIN survey.feature_state s ON s.layer_id = ${layerId} AND s.feature_id = x.id
     WHERE s.gone_submission_id IS NULL AND COALESCE(s.current_geometry, f.geom) IS NOT NULL`;
}

/** Polygon layers of uploaded files on the map whose place is `placeCd`, and with `villages` also of the villages they lie in. */
async function placeFiles(
  tx: Pick<Tx, 'execute'>,
  placeCd: number,
  villages: boolean,
): Promise<number[]> {
  const { rows } = await tx.execute<{ id: number }>(sql`
    SELECT l.layer_id::int AS id FROM gis.layers l JOIN gis.datasets d ON d.dataset_id = l.dataset_id
     WHERE l.is_live AND l.geometry_type = 'POLYGON' AND d.status <> 'DELETED' AND d.source_format IS DISTINCT FROM 'SURVEY'
       AND (${SCHEME_OF('d.scheme_cd')} = ${placeCd}
            OR (${villages} AND d.scheme_cd IN (
                  SELECT v.place_cd FROM gis.dataset_villages dv
                    JOIN gis.villages v ON v.village_id = dv.village_id AND v.status <> 'DELETED'
                    JOIN gis.datasets sd ON sd.dataset_id = dv.dataset_id AND sd.status <> 'DELETED'
                   WHERE ${SCHEME_OF('sd.scheme_cd')} = ${placeCd})))
     ORDER BY 1`);
  return rows.map((row) => row.id);
}

/**
 * Outlines of files, worked out once per imported file and kept: a concave hull of thousands of plots takes a fraction of a
 * second with GEOS 3.11 or later, but much longer with older GEOS, and a file's outline changes only when it is imported
 * again. Plots added by surveys are not in it: the rules keep them inside it (or outside every file) anyway.
 */
const outlines = new Map<
  number,
  { importId: string | null; ewkb: string | null }
>();
const MAX_OUTLINES = 200;
/** Whether GEOS has the fast concave hull (3.11+). Older GEOS falls back to the convex hull, which only ever allows more. */
let fastHull: boolean | undefined;

/** The file's outline as a geometry expression: drawn around all its plots, gaps and roads inside counted as inside. */
async function outline(tx: Pick<Tx, 'execute'>, layerId: number): Promise<SQL> {
  const { rows } = await tx.execute<{ importId: string | null }>(
    sql`SELECT import_id::text AS "importId" FROM gis.layers WHERE layer_id = ${layerId}`,
  );
  const importId = rows[0]?.importId ?? null;
  let kept = outlines.get(layerId);
  if (!kept || importId === null || kept.importId !== importId) {
    if (fastHull === undefined) {
      const { rows: geos } = await tx.execute<{ version: string }>(
        sql`SELECT split_part(postgis_geos_version(), '-', 1) AS version`,
      );
      const [major = 0, minor = 0] = geos[0]!.version.split('.').map(Number);
      fastHull = major > 3 || (major === 3 && minor >= 11);
    }
    const hull = fastHull
      ? sql`ST_ConcaveHull(ST_Collect(geom), ${OUTLINE_CONCAVITY}, false)`
      : sql`ST_ConvexHull(ST_Collect(geom))`;
    const { rows: shape } = await tx.execute<{ ewkb: string | null }>(sql`
      SELECT encode(ST_AsEWKB(${hull}), 'hex') AS ewkb FROM ${featureTable(layerId)} WHERE ST_Dimension(geom) = 2`);
    kept = { importId, ewkb: shape[0]?.ewkb ?? null };
    if (outlines.size >= MAX_OUTLINES)
      outlines.delete(outlines.keys().next().value!);
    outlines.set(layerId, kept);
  }
  return kept.ewkb
    ? sql`ST_GeomFromEWKB(decode(${kept.ewkb}, 'hex'))`
    : sql`NULL::geometry`;
}

/**
 * Measures a new plot (`shape`, WGS 84) against the rules: its own shape, the plots it would cover, and where it lies. Against
 * a file's plot: overlap with that file's plots and the file's outline. Outside every file: overlap with the place's
 * "Surveyor-added plots" and its own files, and it must touch a file of the place or of its villages.
 */
export async function checkNewPlot(
  tx: Pick<Tx, 'execute'>,
  target: NewPlotTarget,
  shape: SQL,
): Promise<NewPlotCheck> {
  const { minAreaSqM, minWidthM, thinSqM, overlapSqM, outsideSqM, touchM } =
    NEW_PLOT_RULES;
  const { rows: own } = await tx.execute<{
    valid: boolean;
    areaSqM: number;
    perimeterM: number;
    thinSqM: number | null;
  }>(sql`
    WITH n AS (SELECT ${shape} AS g)
    SELECT ok AS valid, CASE WHEN ok THEN ST_Area(g::geography) ELSE 0 END AS "areaSqM",
           CASE WHEN ok THEN ST_Perimeter(g::geography) ELSE 0 END AS "perimeterM",
           -- What an opening (shrink by half the width, then grow back) takes away: the parts narrower than minWidthM.
           CASE WHEN ok THEN ST_Area(g::geography)
                             - COALESCE(ST_Area(ST_Buffer(ST_Buffer(g::geography, ${-minWidthM / 2}), ${minWidthM / 2})), 0) END AS "thinSqM"
      FROM (SELECT g, ST_IsValid(g) AND NOT ST_IsEmpty(g) AND GeometryType(g) IN ('POLYGON', 'MULTIPOLYGON') AS ok FROM n) v`);
  const base = own[0]!;
  const check: NewPlotCheck = {
    areaSqM: base.areaSqM,
    perimeterM: base.perimeterM,
    valid: base.valid,
    tooSmall: base.valid && base.areaSqM < minAreaSqM,
    thin: base.valid && (base.thinSqM ?? 0) > thinSqM,
    overlaps: [],
    outside: null,
    away: false,
  };
  if (!base.valid) return check;

  const own3857 = sql`(SELECT ST_Transform(${shape}, 3857))`;
  const covered = target.surveyMade
    ? [
        ...(target.layerId !== null ? [target.layerId] : []),
        ...(await placeFiles(tx, target.placeCd, false)),
      ]
    : [target.layerId!];
  if (covered.length > 0) {
    const { rows } = await tx.execute<NewPlotCheck['overlaps'][number]>(sql`
      WITH n AS (SELECT ${shape} AS g),
           hit AS (SELECT p.layer_id, p.feature_id, p.vals,
                          ST_Intersection(CASE WHEN ST_IsValid(p.geom) THEN p.geom ELSE ST_MakeValid(p.geom) END, n.g) AS g
                     FROM n, (${sql.join(
                       covered.map((layerId) => currentPlots(layerId, own3857)),
                       sql` UNION ALL `,
                     )}) p
                    WHERE ST_Intersects(p.geom, n.g) AND ST_Dimension(p.geom) = 2)
      SELECT layer_id AS "layerId", feature_id::float8 AS "featureId", ${plotNoOf('vals')} AS "plotNo",
             ST_Area(g::geography) AS "areaSqM", ST_AsGeoJSON(g, 9)::jsonb AS geometry
        FROM hit WHERE ST_Area(g::geography) > ${overlapSqM}
       ORDER BY 4 DESC LIMIT ${MAX_OVERLAPS}`);
    check.overlaps = rows;
  }

  if (!target.surveyMade) {
    const { rows } = await tx.execute<{
      areaSqM: number | null;
      geometry: unknown;
    }>(sql`
      WITH n AS (SELECT ${shape} AS g), d AS (SELECT ST_Difference(n.g, ${await outline(tx, target.layerId!)}) AS g FROM n)
      SELECT ST_Area(g::geography) AS "areaSqM", ST_AsGeoJSON(g, 9)::jsonb AS geometry FROM d`);
    const out = rows[0];
    if (out?.areaSqM && out.areaSqM > outsideSqM)
      check.outside = { areaSqM: out.areaSqM, geometry: out.geometry };
  } else {
    const files = await placeFiles(tx, target.placeCd, true);
    if (files.length > 0) {
      const shapes: SQL[] = [];
      for (const layerId of files)
        shapes.push(sql`(${await outline(tx, layerId)})`);
      const { rows } = await tx.execute<{ near: boolean }>(sql`
        WITH n AS (SELECT ${shape} AS g)
        SELECT EXISTS (SELECT 1 FROM n, (VALUES ${sql.join(shapes, sql`, `)}) o(g)
                        WHERE o.g IS NOT NULL AND ST_DWithin(n.g::geography, o.g::geography, ${touchM})) AS near`);
      check.away = !rows[0]!.near;
    }
  }
  return check;
}

/** The first rule a new plot breaks, said plainly, or null. The web map shows every one; a save refuses with this. */
export function newPlotProblem(check: NewPlotCheck): string | null {
  if (!check.valid)
    return 'The sides of the plot cross each other. Move the corners so they do not';
  if (check.tooSmall)
    return `The plot is smaller than ${NEW_PLOT_RULES.minAreaSqM} sq m`;
  if (check.thin)
    return `Part of the plot is narrower than ${NEW_PLOT_RULES.minWidthM} m`;
  if (check.overlaps.length > 0) {
    const no = check.overlaps[0]!.plotNo;
    return no
      ? `The new plot covers part of plot ${no}. Move its corners off that plot`
      : 'The new plot covers part of another plot. Move its corners off that plot';
  }
  if (check.outside)
    return "The plot goes outside its file's area. Keep it inside; touching the edge is fine";
  if (check.away)
    return 'The plot is away from every file of this scheme. Draw it touching a file';
  return null;
}
