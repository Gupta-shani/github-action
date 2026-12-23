import { NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { ClientInfo } from '../auth/decorators/client-info.js';
import type { Tx } from '../auth/services/auth-audit.service.js';
import type { Decision } from '../auth/services/access.service.js';
import {
  DATASET_COLUMNS,
  type DatasetAccess,
  type DatasetRow,
  type GisAccess,
} from '../gis/services/gis-access.service.js';
import { type FormField, fieldsOfFile, propertyOf } from './form-rules.js';
import {
  FILE_PLACES,
  PLACE_NAMES,
  PLOT_NO_KEYS,
  PLOT_NO_NAMES,
  SCHEME_OF,
  VILLAGE_SCHEMES,
  type VillageScheme,
  placeRights,
} from './survey-place.js';

/** A file the caller may see surveys of and see on the map, with what they may do there and the columns hidden from them. */
export interface PlotLayer {
  layerId: number;
  fileName: string;
  zoneCd: number | null;
  zoneName: string | null;
  /** The file's scheme, or for a village's own file the village (a negative code). */
  schemeCd: number;
  schemeName: string | null;
  /** A village's own file: its place is the village (schemeCd, schemeName), and it has no zone or scheme of its own. */
  village: boolean;
  /** A village's own file: the schemes (with their zones) the village lies in; [] for a scheme's file. */
  parents: VillageScheme[];
  featureCount: number;
  /** The attribute holding plot numbers (as plotNoKey decides: the file's Plot_No-like one, else "Plot_No"). */
  plotNoKey: string;
  canApprove: boolean;
  canExport: boolean;
  /** Columns a policy hides from this person on the map (gis_file.VIEW mask_columns): hidden in survey screens too. */
  hidden: string[];
  /** Most rows of this file one export may hold, by policy (gis_file.VIEW max_rows); null = no such cap. */
  maxRows: number | null;
  /** The file as access rules read it (for a further decision, e.g. gis_file.EXPORT). */
  dataset: {
    name: string;
    nodeCd: number;
    status: string;
    sourceFormat: string | null;
    createdBy: number;
  };
}

/** The column names a gis_file.VIEW decision hides (its mask_columns obligation). */
const maskOf = (decision: Decision): string[] => {
  const mask = decision.obligations['mask_columns'];
  return Array.isArray(mask)
    ? mask.filter((name): name is string => typeof name === 'string')
    : [];
};

/** The cap a decision's max_rows obligation puts on one export, or null. */
export const maxRowsOf = (decision: Decision): number | null => {
  const cap = Number(decision.obligations['max_rows']);
  return Number.isInteger(cap) && cap > 0 ? cap : null;
};

/** The files on the map the caller may see surveys of (survey.VIEW) and see on the map (gis_file.VIEW). */
export async function visibleLayers(
  tx: Tx,
  access: GisAccess,
  client: ClientInfo,
): Promise<PlotLayer[]> {
  const { rows } = await tx.execute<{
    layerId: number;
    id: number;
    name: string;
    description: string | null;
    nodeCd: number;
    status: string;
    version: number;
    sourceFormat: string | null;
    fileName: string | null;
    createdBy: number;
    schemeCd: number;
    zoneCd: number | null;
    zoneName: string | null;
    schemeName: string | null;
    parents: VillageScheme[];
    featureCount: number;
    plotNoKey: string;
    canApprove: boolean;
    canExport: boolean;
  }>(sql`
    WITH ${placeRights(access.env(client), sql`SELECT DISTINCT scheme_cd FROM gis.datasets WHERE status <> 'DELETED'`)}
    SELECT l.layer_id::int AS "layerId", ${DATASET_COLUMNS}, p.scheme_cd AS "schemeCd", d.zone_cd AS "zoneCd",
           ${PLACE_NAMES('d.zone_cd', 'p.scheme_cd')},
           CASE WHEN p.scheme_cd < 0 THEN ${VILLAGE_SCHEMES('-p.scheme_cd')} ELSE '[]'::json END AS parents,
           l.feature_count::float8 AS "featureCount",
           COALESCE((SELECT a ->> 'name' FROM jsonb_array_elements(l.attributes) a WHERE lower(a ->> 'name') IN ${sql.raw(PLOT_NO_NAMES)} LIMIT 1),
                    'Plot_No') AS "plotNoKey",
           a.can_approve AS "canApprove", a.can_export AS "canExport"
      FROM gis.layers l
      JOIN gis.datasets d ON d.dataset_id = l.dataset_id
      JOIN access a ON a.node = d.scheme_cd
     CROSS JOIN LATERAL (SELECT ${SCHEME_OF('d.scheme_cd')} AS scheme_cd) p
     WHERE l.is_live AND d.status <> 'DELETED' AND a.can_view
     ORDER BY p.scheme_cd, d.name, l.layer_id`);
  const decisions = await access.decideEach(
    tx,
    client,
    'gis_file.VIEW',
    rows.map((row) => ({ ...row, key: row.layerId })),
  );
  const layers: PlotLayer[] = [];
  for (const row of rows) {
    const decision = decisions.get(row.layerId)!;
    if (!decision.allowed) continue;
    layers.push({
      layerId: row.layerId,
      fileName: row.name,
      zoneCd: row.zoneCd,
      zoneName: row.zoneName,
      schemeCd: row.schemeCd,
      schemeName: row.schemeName,
      village: row.schemeCd < 0,
      parents: row.parents,
      featureCount: row.featureCount,
      plotNoKey: row.plotNoKey,
      canApprove: row.canApprove,
      canExport: row.canExport,
      hidden: maskOf(decision),
      maxRows: maxRowsOf(decision),
      dataset: {
        name: row.name,
        nodeCd: row.nodeCd,
        status: row.status,
        sourceFormat: row.sourceFormat,
        createdBy: row.createdBy,
      },
    });
  }
  return layers;
}

/** The file behind each of these layers, as access rules read it. */
async function layerFiles(tx: Tx, layerIds: number[]) {
  if (layerIds.length === 0) return [];
  const { rows } = await tx.execute<
    DatasetRow & { layerId: number } & Record<string, unknown>
  >(sql`
    SELECT l.layer_id::int AS "layerId", ${DATASET_COLUMNS}
      FROM gis.layers l JOIN gis.datasets d ON d.dataset_id = l.dataset_id
     WHERE l.layer_id = ANY(${`{${layerIds.join(',')}}`}::bigint[])`);
  return rows;
}

/**
 * The columns hidden from the caller on each of these layers (gis_file.VIEW mask_columns), for screens that show values
 * of surveys: a column a policy hides on the map stays hidden in every survey screen and export. One decision for all.
 */
export async function hiddenColumns(
  tx: Tx,
  access: GisAccess,
  client: ClientInfo,
  layerIds: number[],
): Promise<Map<number, string[]>> {
  const files = await layerFiles(tx, layerIds);
  const decisions = await access.decideEach(
    tx,
    client,
    'gis_file.VIEW',
    files.map((file) => ({ ...file, key: file.layerId })),
  );
  const hidden = new Map<number, string[]>();
  for (const file of files) {
    const names = maskOf(decisions.get(file.layerId)!);
    if (names.length) hidden.set(file.layerId, names);
  }
  return hidden;
}

/** For each of these layers, the columns hidden from the caller on the map, or null when they may not see the file. */
export async function layerMasks(
  tx: Tx,
  access: GisAccess,
  client: ClientInfo,
  layerIds: number[],
): Promise<Map<number, string[] | null>> {
  const files = await layerFiles(tx, layerIds);
  const decisions = await access.decideEach(
    tx,
    client,
    'gis_file.VIEW',
    files.map((file) => ({ ...file, key: file.layerId })),
  );
  return new Map(
    files.map((file) => {
      const decision = decisions.get(file.layerId)!;
      return [file.layerId, decision.allowed ? maskOf(decision) : null];
    }),
  );
}

/** What survey lists do with the files of their rows: leave out those the caller may not see, keep hidden values out of reach. */
export interface SurveyMasks {
  /** Files the caller may not see on the map (gis_file.VIEW): their surveys are not shown. */
  denied: number[];
  /** Files with any column hidden from the caller. */
  masked: number[];
  /** Files whose plot number is hidden from the caller. */
  noNumber: number[];
  /** The columns hidden in each file (only files with some). */
  hidden: Map<number, string[]>;
}

/**
 * The files of every place where the caller may see surveys (replaced ones too: their surveys stay listed), sorted by what
 * their gis_file.VIEW decision allows. One decision for all.
 */
export async function surveyMasks(
  tx: Tx,
  access: GisAccess,
  client: ClientInfo,
): Promise<SurveyMasks> {
  const { rows } = await tx.execute<{ id: number }>(sql`
    WITH ${placeRights(access.env(client), FILE_PLACES)}
    SELECT l.layer_id::int AS id FROM gis.layers l JOIN gis.datasets d ON d.dataset_id = l.dataset_id
      JOIN access a ON a.node = d.scheme_cd WHERE a.can_view`);
  const masks: SurveyMasks = {
    denied: [],
    masked: [],
    noNumber: [],
    hidden: new Map(),
  };
  for (const [id, hidden] of await layerMasks(
    tx,
    access,
    client,
    rows.map((row) => row.id),
  )) {
    if (hidden === null) masks.denied.push(id);
    else if (hidden.length) {
      masks.masked.push(id);
      masks.hidden.set(id, hidden);
      if (hidesPlotNo(hidden)) masks.noNumber.push(id);
    }
  }
  return masks;
}

/** Layer ids as a bigint[] query parameter. */
export const layerIdList = (ids: number[]) =>
  sql`${`{${ids.join(',')}}`}::bigint[]`;

/**
 * One file the caller must be allowed to see on the map (gis_file.VIEW), as the web map's plot tools need: the columns
 * hidden from them there. A file they may not see is "not found", as on the map.
 */
export async function fileView(
  tx: Tx,
  access: GisAccess,
  client: ClientInfo,
  layerId: number,
): Promise<string[]> {
  const hidden = (await layerMasks(tx, access, client, [layerId])).get(layerId);
  if (!hidden) throw new NotFoundException('Plot not found');
  return hidden;
}

/**
 * For each scheme, the columns hidden from the caller in its "Surveyor-added plots" file (the one there is, or the one the
 * first new plot drawn outside every file will make: survey.scheme_plots_layer), or null when they may not see it.
 */
export async function schemePlotsMasks(
  tx: Tx,
  access: GisAccess,
  client: ClientInfo,
  schemeCds: number[],
  userId: number,
): Promise<Map<number, string[] | null>> {
  if (schemeCds.length === 0) return new Map();
  const { rows } = await tx.execute<
    Omit<DatasetAccess, 'id'> & Record<string, unknown>
  >(sql`
    SELECT DISTINCT ON (d.scheme_cd) ${DATASET_COLUMNS} FROM gis.datasets d
     WHERE d.scheme_cd = ANY(${`{${schemeCds.join(',')}}`}::int[]) AND d.source_format = 'SURVEY' AND d.status <> 'DELETED'
     ORDER BY d.scheme_cd, d.dataset_id`);
  const found = new Map(rows.map((row) => [row.nodeCd, row]));
  const files = schemeCds.map((cd) => ({
    ...(found.get(cd) ?? {
      nodeCd: cd,
      status: 'READY',
      sourceFormat: 'SURVEY',
      createdBy: userId,
    }),
    key: cd,
  }));
  const decisions = await access.decideEach(tx, client, 'gis_file.VIEW', files);
  return new Map(
    files.map((file) => {
      const decision = decisions.get(file.key)!;
      return [file.key, decision.allowed ? maskOf(decision) : null];
    }),
  );
}

/** Does this list of hidden columns hide the plot number (Plot_No in any case)? */
export const hidesPlotNo = (hidden: string[]): boolean =>
  hidden.some((name) => PLOT_NO_KEYS.includes(name.toLowerCase()));

/** The attribute names of the file behind a layer; null for surveyor-added plots, which have no file. */
export async function fileAttributes(
  tx: Pick<Tx, 'execute'>,
  layerId: number,
): Promise<string[] | null> {
  const { rows } = await tx.execute<{ names: string[] | null }>(sql`
    SELECT CASE WHEN d.source_format = 'SURVEY' THEN NULL
                ELSE ARRAY(SELECT a ->> 'name' FROM jsonb_array_elements(l.attributes) a) END AS names
      FROM gis.layers l JOIN gis.datasets d ON d.dataset_id = l.dataset_id
     WHERE l.layer_id = ${layerId}`);
  return rows[0]?.names ?? null;
}

/** fileAttributes for several layers at once (an export across files): layer id → its column names (null: no file). */
export async function filesAttributes(
  tx: Pick<Tx, 'execute'>,
  layerIds: number[],
): Promise<Map<number, string[] | null>> {
  const { rows } = await tx.execute<{ id: number; names: string[] | null }>(sql`
    SELECT l.layer_id::int AS id, CASE WHEN d.source_format = 'SURVEY' THEN NULL
                ELSE ARRAY(SELECT a ->> 'name' FROM jsonb_array_elements(l.attributes) a) END AS names
      FROM gis.layers l JOIN gis.datasets d ON d.dataset_id = l.dataset_id
     WHERE l.layer_id = ANY(${layerIds.length ? layerIds : [0]}::bigint[])`);
  return new Map(rows.map((row) => [row.id, row.names]));
}

/** The form questions a survey of a plot of this file answers: the file's own attributes, none hidden from the person. */
export const surveyFields = (
  fields: FormField[],
  attributes: string[] | null,
  hidden: string[],
): FormField[] =>
  fieldsOfFile(fields, attributes).filter(
    (field) => !hidden.includes(propertyOf(field)),
  );

/**
 * The answers kept for `fields`: one to another question of the form (not in this file, or a column hidden from the person,
 * whose value the app is not shown) is dropped, not refused, so the stored value stays as it is. A key that is no question
 * at all stays, for checkValues to refuse.
 */
export const answersFor = (
  form: FormField[],
  fields: FormField[],
  values: Record<string, unknown>,
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(values).filter(
      ([key]) =>
        fields.some((field) => field.key === key) ||
        !form.some((field) => field.key === key),
    ),
  );

/**
 * The form questions each part of a divide answers: only the file's own attributes, no photos and no plot number (typed
 * for each part apart), and none of the columns hidden from the caller (`hidden`).
 */
export async function partFields(
  tx: Pick<Tx, 'execute'>,
  fields: FormField[],
  layerId: number,
  hidden: string[],
): Promise<FormField[]> {
  return answerFields(fields, await fileAttributes(tx, layerId), hidden);
}

/** The same questions for a file's attribute names (null: surveyor-added plots, every question). */
export const answerFields = (
  fields: FormField[],
  attributes: string[] | null,
  hidden: string[],
): FormField[] =>
  surveyFields(fields, attributes, hidden).filter(
    (field) =>
      field.type !== 'PHOTO' &&
      field.type !== 'NOTE' &&
      !PLOT_NO_KEYS.includes(propertyOf(field).toLowerCase()),
  );

/** Survey log entries with the plot numbers they recorded (typed, of parts, of joined plots) taken out, for a caller from whom the plot number is hidden. */
export function withoutPlotNumbers<T extends { detail?: unknown }>(
  history: T[],
): T[] {
  return history.map((entry) => {
    if (!entry.detail || typeof entry.detail !== 'object') return entry;
    const {
      plotNo: _no,
      parts: _parts,
      joined: _joined,
      ...detail
    } = entry.detail as Record<string, unknown>;
    return { ...entry, detail };
  });
}
