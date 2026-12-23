import { Agent, get } from 'node:http';
import { promisify } from 'node:util';
import { gzip as gzipCallback } from 'node:zlib';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type SQL, sql } from 'drizzle-orm';
import type { Actor } from '../../auth/services/admin-transaction.service.js';
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import type { Tx } from '../../auth/services/auth-audit.service.js';
import { accessChanged } from '../../../common/utils/access-changed.js';
import { etagMatches, etagOf } from '../../../common/utils/etag.js';
import type { Env } from '../../../config/env.js';
import { APP_DB, type Database } from '../../../db/db.module.js';
import {
  DATASET_ATTRIBUTES_SQL,
  DATASET_COLUMNS,
  type DatasetAccess,
  GisAccess,
  type GisPermission,
} from './gis-access.service.js';
import {
  type GeometryType,
  type LayerAttribute,
  type LayerStyle,
  type RuleCondition,
  defaultStyle,
  maskStyle,
  validateStyle,
} from '../utils/style.js';
import { plotLineage } from '../../survey/plot-lineage.js';
import {
  adjustAttribute,
  type ValueChange,
} from '../utils/survey-attributes.js';

/** Feature ids of a layer's surveyed plots, by survey state. */
export interface SurveyStatus {
  approved: number[];
  waiting: number[];
}

export interface LayerView {
  id: number;
  datasetId: number;
  name: string;
  geometryType: GeometryType;
  featureCount: number;
  /** West, south, east, north: where the layer has features. */
  bbox: [number, number, number, number] | null;
  /** The attributes this caller may see (a policy can hide some: obligation mask_columns). */
  attributes: LayerAttribute[];
  hidden: string[];
  /** The dataset version plus the survey version: part of every tile address, so neither a replaced file nor an approved survey change shows stale tiles. */
  version: number;
  /** Some plots have approved survey changes: tables and exports read them over the imported values. */
  surveyed: boolean;
  dataset: DatasetAccess & { name: string };
  /** A policy may cap how many rows leave in one export (obligation max_rows). */
  maxRows: number | null;
}

export interface FeatureQuery {
  limit: number;
  offset: number;
  sort?: string | undefined;
  descending: boolean;
  search?: string | undefined;
  filters: RuleCondition[];
}

/** A layer as the map draws it (`forScheme`). */
export type MapLayer = {
  id: number;
  datasetId: number;
  datasetName: string;
  name: string;
  geometryType: GeometryType;
  featureCount: number;
  bbox: [number, number, number, number] | null;
  attributes: LayerAttribute[];
  style: LayerStyle;
  styleVersion: number;
  zOrder: number;
  version: number;
  /** A village's own file (drawn under the scheme files; a Scheme / Village choice on the map picks which a tap surveys). */
  village: boolean;
};

/** A layer as `list` gives it: with what the caller may do to it. */
export type ListedLayer = MapLayer & { canStyle: boolean; canExport: boolean };

/** The codes of a scheme and of the places below it, as a SELECT. */
const schemePlaces = (schemeCd: number) =>
  sql`SELECT unnest(ARRAY[h.lvl3_cd, h.lvl4_cd, h.lvl5_cd, h.lvl6_cd, h.lvl7_cd, h.leaf_cd]) FROM master.proj_hier h WHERE h.lvl3_cd = ${schemeCd}`;

/** The most layers one tile request may ask for. */
export const MAX_TILE_LAYERS = 60;

export interface Tile {
  body: Buffer;
  encoding: string | undefined;
}

const VIEW_TTL_MS = 15_000;
const MAX_FILTERS = 10;
const COUNT_CAP = 10_000;
const MANY_VALUES = 2000;
/** Tiles made ahead for a newly imported layer. */
const WARM_TILES = 80;
const OPS = [
  'eq',
  'ne',
  'gt',
  'gte',
  'lt',
  'lte',
  'contains',
  'empty',
  'not_empty',
];

const gzip = promisify(gzipCallback);

/** West, south, east, north of a tile, in degrees. */
function tileBounds(
  z: number,
  x: number,
  y: number,
): [number, number, number, number] {
  const n = 2 ** z;
  const latitude = (row: number) =>
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / n))) * 180) / Math.PI;
  return [
    (x / n) * 360 - 180,
    latitude(y + 1),
    ((x + 1) / n) * 360 - 180,
    latitude(y),
  ];
}

const escapeLike = (value: string): string =>
  value.replace(/[\\%_]/g, (match) => `\\${match}`);

/** A plain decimal number as text, short enough that it always fits a float8. */
const NUMBER_TEXT =
  '^\\s*[-+]?(\\d{1,30}(\\.\\d{0,30})?|\\.\\d{1,30})([eE][-+]?\\d{1,2})?\\s*$';

/**
 * An attribute read as a number, or NULL where the value is not one. An approved survey can write text into a number
 * attribute; a plain cast would make the whole query fail on that one row.
 */
export const numberOf = (name: string): SQL =>
  sql`CASE WHEN f.properties ->> ${name} ~ ${NUMBER_TEXT} THEN (f.properties ->> ${name})::float8 END`;

/**
 * The features of a layer. The id is a number the API read from the database, never text from a request. With `surveyed`,
 * approved survey changes (survey.feature_state) replace the imported values and shape, and plots drawn in the survey are
 * added; the imported table itself is never changed.
 */
export const featureTable = (layerId: number, surveyed = false): SQL => {
  if (!Number.isSafeInteger(layerId) || layerId <= 0) {
    throw new BadRequestException('No such layer');
  }
  if (!surveyed) {
    return sql.raw(`gis.f_${layerId}`);
  }
  // Plots with no approved change are read straight from the imported table, so a search or filter on it still uses that
  // table's indexes; only the (few) plots with approved changes are combined with their imported values.
  // A plot joined away into another (gone_submission_id) is no longer listed; its history stays.
  const changed = `s.layer_id = ${layerId} AND (s.current_values IS NOT NULL OR s.current_geometry IS NOT NULL OR s.gone_submission_id IS NOT NULL)`;
  return sql.raw(`(SELECT f.feature_id, f.geom, f.properties FROM gis.f_${layerId} f
                    WHERE NOT EXISTS (SELECT 1 FROM survey.feature_state s WHERE s.feature_id = f.feature_id AND ${changed})
                   UNION ALL
                   SELECT s.feature_id, COALESCE(s.current_geometry, f.geom), COALESCE(s.current_values, f.properties)
                     FROM survey.feature_state s LEFT JOIN gis.f_${layerId} f ON f.feature_id = s.feature_id
                    WHERE ${changed} AND s.gone_submission_id IS NULL AND (f.feature_id IS NOT NULL OR s.current_geometry IS NOT NULL))`);
};

/** The plots with approved survey values, as changes to their imported values, by layer and survey version. */
const changesBySurvey = new Map<string, ValueChange[]>();

/**
 * The attributes of a layer with approved survey changes: the import's measures, adjusted for the plots whose approved
 * values differ from the imported ones. Only those plots are read (a few), never the whole layer, so this stays fast on
 * a layer of any size.
 */
async function surveyAttributes(
  db: Pick<Tx, 'execute'>,
  layerId: number,
  version: number,
  fileAttributes: LayerAttribute[],
): Promise<LayerAttribute[]> {
  const key = `${layerId}:${version}`;
  let changes = changesBySurvey.get(key);
  if (!changes) {
    const { rows } = await db.execute<
      ValueChange & Record<string, unknown>
    >(sql`
      SELECT e.key, e.value AS "new", f.properties -> e.key AS "old", count(*)::int AS n
        FROM survey.feature_state s
        LEFT JOIN ${featureTable(layerId)} f ON f.feature_id = s.feature_id
       CROSS JOIN LATERAL jsonb_each(s.current_values) e
       WHERE s.layer_id = ${layerId} AND s.current_values IS NOT NULL AND e.value IS DISTINCT FROM (f.properties -> e.key)
       GROUP BY 1, 2, 3`);
    changes = rows.map((row) => ({
      key: row.key,
      new: row.new ?? null,
      old: row.old ?? null,
      n: row.n,
    }));
    if (changesBySurvey.size > 200) changesBySurvey.clear();
    changesBySurvey.set(key, changes);
  }
  if (changes.length === 0) return fileAttributes;
  const { rows } = await db.execute<{
    counted: Record<
      string,
      { value: string | number | boolean; count: number }[]
    >;
  }>(sql`
    SELECT attribute_values AS counted FROM gis.layers WHERE layer_id = ${layerId}`);
  const counted = rows[0]?.counted ?? {};
  const adjust = (name: string, base?: LayerAttribute) =>
    adjustAttribute(
      name,
      base,
      counted[name] ?? null,
      changes.filter((change) => change.key === name),
    );
  const touched = new Set(changes.map((change) => change.key));
  const own = new Set(fileAttributes.map((attribute) => attribute.name));
  return [
    ...fileAttributes.map((attribute) =>
      touched.has(attribute.name)
        ? adjust(attribute.name, attribute)
        : attribute,
    ),
    ...[...touched]
      .filter((name) => !own.has(name))
      .sort()
      .map((name) => adjust(name)),
  ];
}

const bboxSql = (column: string) =>
  sql.raw(
    `CASE WHEN ${column} IS NOT NULL THEN ARRAY[ST_XMin(${column}), ST_YMin(${column}), ST_XMax(${column}), ST_YMax(${column})] END`,
  );

/** Layers on the map: their list, their styles and order, their tiles, their features. */
@Injectable()
export class LayersService {
  private readonly views = new Map<
    string,
    { at: number; view: Promise<LayerView> }
  >();
  private readonly stats = new Map<string, unknown>();
  private readonly tiles = new Map<string, Tile | null>();
  private readonly fetching = new Map<string, Promise<Tile | null>>();
  private tileBytes = 0;
  private readonly tileBudget: number;
  private readonly martin: string;
  private readonly agent = new Agent({ keepAlive: true, maxSockets: 32 });

  constructor(
    @Inject(APP_DB) private readonly db: Database,
    private readonly access: GisAccess,
    config: ConfigService<Env, true>,
  ) {
    this.tileBudget =
      config.get('TILE_CACHE_MB', { infer: true }) * 1024 * 1024;
    this.martin = config.get('MARTIN_URL', { infer: true }).replace(/\/$/, '');
    // A change of roles, places or policies must not wait for the 15 seconds a decision is remembered.
    accessChanged.on('changed', () => this.views.clear());
  }

  /** Every layer the caller may see, top of the drawing order first, with its style and what the caller may do to it. */
  list(actor: Actor, client: ClientInfo): Promise<ListedLayer[]> {
    return this.query(actor, client, undefined, true) as Promise<ListedLayer[]>;
  }

  /**
   * The layers of the files placed in a scheme or below it, then the layers of the files of the villages those files lie
   * in, that the caller may see, top first (village files last: they are drawn under the scheme's): only what drawing needs.
   */
  forScheme(
    actor: Actor,
    client: ClientInfo,
    schemeCd: number,
  ): Promise<MapLayer[]> {
    return this.query(actor, client, schemeCd, false);
  }

  private query(
    actor: Actor,
    client: ClientInfo,
    schemeCd: number | undefined,
    rights: boolean,
  ): Promise<MapLayer[]> {
    const env = this.access.env(client);
    const may = (permission: GisPermission) =>
      sql`(master.authorize(${permission}, d.scheme_cd, a.attrs, ${env}::jsonb)).allowed`;
    return this.access.tx(actor, client, async (tx) => {
      const { rows } = await tx.execute<
        MapLayer & {
          obligations: Record<string, unknown>;
          surveyVersion: number;
        }
      >(sql`
        SELECT l.layer_id::int AS id, d.dataset_id::int AS "datasetId", d.name AS "datasetName", l.name, l.geometry_type AS "geometryType",
               l.feature_count::float8 AS "featureCount", ${bboxSql('l.bbox')} AS bbox, l.attributes, l.style,
               l.style_version AS "styleVersion", l.z_order AS "zOrder", d.version + l.survey_version AS version, v.obligations,
               l.survey_version AS "surveyVersion", d.scheme_cd < 0 AS village
               ${rights ? sql`, ${may('gis_style.UPDATE')} AS "canStyle", ${may('gis_file.EXPORT')} AS "canExport"` : sql``}
          FROM gis.layers l
          JOIN gis.datasets d ON d.dataset_id = l.dataset_id
         CROSS JOIN LATERAL (SELECT ${DATASET_ATTRIBUTES_SQL} AS attrs) a
         CROSS JOIN LATERAL master.authorize('gis_file.VIEW', d.scheme_cd, a.attrs, ${env}::jsonb) v
         WHERE l.is_live AND d.status <> 'DELETED' AND v.allowed AND NOT (l.source_layer = 'survey' AND l.feature_count = 0)
           ${
             schemeCd === undefined
               ? sql``
               : sql`AND (d.scheme_cd IN (${schemePlaces(schemeCd)})
                                                       OR d.scheme_cd IN (SELECT v.place_cd FROM gis.dataset_villages dv
                                                                            JOIN gis.villages v ON v.village_id = dv.village_id AND v.status = 'ACTIVE'
                                                                            JOIN gis.datasets sd ON sd.dataset_id = dv.dataset_id AND sd.status <> 'DELETED'
                                                                           WHERE sd.scheme_cd IN (${schemePlaces(schemeCd)})))`
           }
         ORDER BY d.scheme_cd < 0, l.z_order DESC, l.layer_id DESC
         LIMIT 1000`);
      return Promise.all(
        rows.map(
          async ({ obligations, attributes, surveyVersion, ...layer }) => {
            const hidden = this.hidden(obligations);
            const all =
              surveyVersion > 0
                ? await surveyAttributes(
                    tx,
                    layer.id,
                    surveyVersion,
                    attributes,
                  )
                : attributes;
            // A style drawn by an attribute this caller may not see would show its name and values: that part is left out.
            return {
              ...layer,
              style: maskStyle(layer.style, hidden),
              attributes: all.filter(
                (attribute) => !hidden.includes(attribute.name),
              ),
            };
          },
        ),
      );
    });
  }

  /**
   * "May this caller see this layer, and which of its attributes?" Asked for every tile and every table page, so the
   * answer is kept for a few seconds per session. A layer the caller may not see does not exist for them.
   */
  async view(
    actor: Actor,
    client: ClientInfo,
    layerId: number,
  ): Promise<LayerView> {
    const key = `${actor.sessionId}:${layerId}`;
    const cached = this.views.get(key);
    if (cached && Date.now() - cached.at < VIEW_TTL_MS) {
      return cached.view;
    }
    // The promise itself is kept: fifty tiles asking at the same moment share one check instead of making fifty.
    const view = this.access.tx(actor, client, async (tx) => {
      const { rows } = await tx.execute<
        {
          layerId: number;
          layerName: string;
          geometryType: GeometryType;
          featureCount: number;
          bbox: [number, number, number, number] | null;
          attributes: LayerAttribute[];
          id: number;
          name: string;
          nodeCd: number;
          status: string;
          sourceFormat: string | null;
          createdBy: number;
          version: number;
          surveyVersion: number;
        } & Record<string, unknown>
      >(sql`
        SELECT l.layer_id::int AS "layerId", l.name AS "layerName", l.geometry_type AS "geometryType", l.feature_count::float8 AS "featureCount",
               ${bboxSql('l.bbox')} AS bbox,
               l.attributes, l.survey_version AS "surveyVersion", ${DATASET_COLUMNS}
          FROM gis.layers l JOIN gis.datasets d ON d.dataset_id = l.dataset_id
         WHERE l.layer_id = ${layerId} AND l.is_live AND d.status <> 'DELETED'`);
      const row = rows[0];
      const decision = row
        ? await this.access.decide(tx, client, 'gis_file.VIEW', row)
        : undefined;
      if (!row || !decision?.allowed) {
        throw new NotFoundException('Layer not found');
      }
      const hidden = this.hidden(decision.obligations);
      const maxRows = Number(decision.obligations['max_rows']);
      const attributes =
        row.surveyVersion > 0
          ? await surveyAttributes(
              tx,
              row.layerId,
              row.surveyVersion,
              row.attributes,
            )
          : row.attributes;
      return {
        id: row.layerId,
        datasetId: row.id,
        name: row.layerName,
        geometryType: row.geometryType,
        featureCount: row.featureCount,
        bbox: row.bbox,
        attributes: attributes.filter(
          (attribute) => !hidden.includes(attribute.name),
        ),
        hidden,
        version: row.version + row.surveyVersion,
        surveyed: row.surveyVersion > 0,
        dataset: {
          id: row.id,
          name: row.name,
          nodeCd: row.nodeCd,
          status: row.status,
          sourceFormat: row.sourceFormat,
          createdBy: row.createdBy,
        },
        maxRows: Number.isInteger(maxRows) && maxRows > 0 ? maxRows : null,
      } satisfies LayerView;
    });
    if (this.views.size > 5000) {
      this.views.clear();
    }
    this.views.set(key, { at: Date.now(), view });
    view.catch(
      () => this.views.get(key)?.view === view && this.views.delete(key),
    );
    return view;
  }

  /** Saves the style of a layer. The style is checked against the layer's own attributes and rebuilt before it is stored. */
  saveStyle(
    actor: Actor,
    client: ClientInfo,
    layerId: number,
    input: unknown,
  ): Promise<{ style: LayerStyle; styleVersion: number }> {
    return this.changeStyle(
      actor,
      client,
      layerId,
      'GIS_STYLE_SAVED',
      (attributes) => validateStyle(input, attributes),
    );
  }

  /** Back to the style a new layer of this geometry starts with. */
  resetStyle(
    actor: Actor,
    client: ClientInfo,
    layerId: number,
  ): Promise<{ style: LayerStyle; styleVersion: number }> {
    return this.changeStyle(
      actor,
      client,
      layerId,
      'GIS_STYLE_RESET',
      (_attributes, geometry) => defaultStyle(geometry, layerId),
    );
  }

  async rename(
    actor: Actor,
    client: ClientInfo,
    layerId: number,
    name: string,
  ): Promise<void> {
    const datasetId = await this.datasetOf(layerId);
    await this.access.forDataset(
      actor,
      client,
      datasetId,
      'gis_file.UPDATE',
      async (tx) => {
        await tx.execute(
          sql`UPDATE gis.layers SET name = ${name} WHERE layer_id = ${layerId} AND is_live`,
        );
        await this.access.event(
          client,
          actor,
          'DATA',
          'GIS_LAYER_RENAMED',
          'SUCCESS',
          { layerId, datasetId, name },
          tx,
        );
      },
    );
    this.forget(layerId);
  }

  /** The drawing order for everyone: the first id is drawn on top. The caller needs the styling permission on every file involved. */
  async reorder(
    actor: Actor,
    client: ClientInfo,
    layerIds: number[],
  ): Promise<void> {
    let refused:
      | {
          permission: string;
          decision: Awaited<ReturnType<GisAccess['decide']>>;
          datasetId: number;
        }
      | undefined;
    try {
      await this.access.tx(actor, client, async (tx) => {
        const { rows } = await tx.execute<
          { layerId: number } & DatasetAccess & Record<string, unknown>
        >(sql`
          SELECT l.layer_id::int AS "layerId", ${DATASET_COLUMNS}
            FROM gis.layers l JOIN gis.datasets d ON d.dataset_id = l.dataset_id
           WHERE l.layer_id IN (${sql.join(
             layerIds.map((id) => sql`${id}`),
             sql`, `,
           )}) AND l.is_live AND d.status <> 'DELETED'
             FOR UPDATE OF l`);
        if (rows.length !== layerIds.length) {
          throw new BadRequestException(
            'The list of layers is out of date. Reload the page',
          );
        }
        const checked = new Set<number>();
        for (const row of rows) {
          if (checked.has(row.id)) continue;
          checked.add(row.id);
          const decision = await this.access.decide(
            tx,
            client,
            'gis_style.UPDATE',
            row,
          );
          if (!decision.allowed) {
            refused = {
              permission: 'gis_style.UPDATE',
              decision,
              datasetId: row.id,
            };
            throw new ForbiddenException(
              await this.access.refusalMessage(tx, decision),
            );
          }
        }
        for (const [index, id] of layerIds.entries()) {
          await tx.execute(
            sql`UPDATE gis.layers SET z_order = ${layerIds.length - index} WHERE layer_id = ${id}`,
          );
        }
        await this.access.event(
          client,
          actor,
          'DATA',
          'GIS_LAYERS_REORDERED',
          'SUCCESS',
          { layerIds },
          tx,
        );
      });
    } catch (error) {
      if (refused) {
        await this.access.denied(
          actor,
          client,
          refused.permission,
          refused.decision,
          { datasetId: refused.datasetId },
        );
      }
      throw error;
    }
  }

  /**
   * One map tile holding every layer asked for (a map with ten layers so makes one request per tile, not ten).
   * `layers` = [layer id, the attributes the style and filter on the caller's map read]. A layer the caller may not see,
   * or that has nothing in this tile, is simply not in the answer; attributes a policy hides never leave.
   * The ETag names exactly what is in the tile: when the caller already holds it (If-None-Match), no tile is made or sent.
   */
  async tile(
    actor: Actor,
    client: ClientInfo,
    z: number,
    x: number,
    y: number,
    layers: [number, string[]][],
    ifNoneMatch?: string,
  ): Promise<{ etag: string; tile?: Tile | null }> {
    const [west, south, east, north] = tileBounds(z, x, y);
    const wanted: { id: number; version: number; props: string[] }[] = [];
    const views = await Promise.all(
      layers.map(([layerId]) =>
        this.view(actor, client, layerId).catch(() => null),
      ),
    );
    for (const [index, [layerId, props]] of layers.entries()) {
      const view = views[index];
      if (!view) continue;
      // Nothing of the layer is in this tile: no need to ask the tile server at all.
      if (
        view.bbox &&
        (view.bbox[0] > east ||
          view.bbox[2] < west ||
          view.bbox[1] > north ||
          view.bbox[3] < south)
      )
        continue;
      const allowed = new Set(
        view.attributes.map((attribute) => attribute.name),
      );
      wanted.push({
        id: layerId,
        version: view.version,
        props: [...new Set(props)].filter((name) => allowed.has(name)).sort(),
      });
    }
    // What is in the answer is fully described by this key (layers, their versions, their attributes): safe to share between callers.
    const key = `${z}/${x}/${y}|${wanted.map((layer) => `${layer.id}:${layer.version}:${JSON.stringify(layer.props)}`).join('|')}`;
    const etag = etagOf(key);
    if (etagMatches(ifNoneMatch, etag)) {
      return { etag };
    }
    if (wanted.length === 0) {
      return { etag, tile: null };
    }
    const hit = this.cached(key);
    if (hit !== undefined) {
      return { etag, tile: hit };
    }
    const parts = await Promise.all(
      wanted.map((layer) => this.layerTile(layer, z, x, y)),
    );
    const present = parts.filter((part): part is Buffer => part !== null);
    // Vector tiles are a list of layers: tiles of single layers are joined by putting them one after the other.
    const tile =
      present.length === 0
        ? null
        : {
            body: await gzip(Buffer.concat(present), { level: 4 }),
            encoding: 'gzip',
          };
    this.remember(key, tile);
    return { etag, tile };
  }

  /**
   * Which plots of a layer have a survey, for the map colours: approved, or waiting for review (a plot divided or joined
   * away is left out). Kept apart from the tiles on purpose, so a new survey or a review decision never makes cached
   * tiles stale; the map applies the list as feature-state. The ETag names the list: unchanged, the answer is a 304.
   */
  async surveyStatus(
    actor: Actor,
    client: ClientInfo,
    layerId: number,
    ifNoneMatch?: string,
  ): Promise<{ etag: string; status?: SurveyStatus }> {
    await this.view(actor, client, layerId);
    const { rows } = await this.db.execute<
      SurveyStatus & Record<string, unknown>
    >(sql`
      SELECT COALESCE(array_agg(feature_id::float8 ORDER BY feature_id) FILTER (WHERE status <> 'SUBMITTED' AND last_surveyed_id IS NOT NULL), '{}') AS approved,
             COALESCE(array_agg(feature_id::float8 ORDER BY feature_id) FILTER (WHERE status = 'SUBMITTED'), '{}') AS waiting
        FROM survey.feature_state WHERE layer_id = ${layerId} AND gone_submission_id IS NULL`);
    const status = rows[0]!;
    const etag = etagOf(
      `${layerId}|${status.approved.join(',')}|${status.waiting.join(',')}`,
    );
    return etagMatches(ifNoneMatch, etag) ? { etag } : { etag, status };
  }

  /** One layer's part of a tile, uncompressed, from the cache or the tile server. */
  private async layerTile(
    layer: { id: number; version: number; props: string[] },
    z: number,
    x: number,
    y: number,
  ): Promise<Buffer | null> {
    const key = `one:${layer.id}:${layer.version}:${z}/${x}/${y}:${JSON.stringify(layer.props)}`;
    const hit = this.cached(key);
    if (hit !== undefined) {
      return hit?.body ?? null;
    }
    // Many maps opening the same place ask for the same tile at once: one request to the tile server serves them all.
    let pending = this.fetching.get(key);
    if (!pending) {
      pending = this.fetchTile(
        `/layer_mvt/${z}/${x}/${y}?layer=${layer.id}&props=${encodeURIComponent(JSON.stringify(layer.props))}`,
      )
        .then((tile) => {
          this.remember(key, tile);
          return tile;
        })
        .finally(() => this.fetching.delete(key));
      this.fetching.set(key, pending);
    }
    return (await pending)?.body ?? null;
  }

  private cached(key: string): Tile | null | undefined {
    const hit = this.tiles.get(key);
    if (hit !== undefined) {
      // Most recently used goes to the end, so the oldest are the first to be dropped.
      this.tiles.delete(key);
      this.tiles.set(key, hit);
    }
    return hit;
  }

  private remember(key: string, tile: Tile | null): void {
    const size = (value: Tile | null) => (value?.body.length ?? 0) + 200;
    // A key stored again replaces its old entry: its size goes, and it moves to the most recently used end.
    const old = this.tiles.get(key);
    if (old !== undefined) {
      this.tiles.delete(key);
      this.tileBytes -= size(old);
    }
    this.tiles.set(key, tile);
    this.tileBytes += size(tile);
    for (const [oldest, value] of this.tiles) {
      if (this.tileBytes <= this.tileBudget) break;
      this.tiles.delete(oldest);
      this.tileBytes -= size(value);
    }
  }

  /**
   * After an import: the tiles of the zoomed-out views of a layer are made once, now, instead of while the first
   * person to open the map waits for them. (With the default style; a style that reads attributes gets its own tiles.)
   */
  async warm(
    layerId: number,
    version: number,
    bbox: [number, number, number, number],
  ): Promise<void> {
    const column = (longitude: number, n: number) =>
      Math.min(n - 1, Math.max(0, Math.floor(((longitude + 180) / 360) * n)));
    const row = (latitude: number, n: number) => {
      const radians =
        (Math.max(-85.05, Math.min(85.05, latitude)) * Math.PI) / 180;
      return Math.min(
        n - 1,
        Math.max(
          0,
          Math.floor(
            ((1 -
              Math.log(Math.tan(radians) + 1 / Math.cos(radians)) / Math.PI) /
              2) *
              n,
          ),
        ),
      );
    };
    let made = 0;
    for (let z = 0; z <= 12 && made < WARM_TILES; z++) {
      const n = 2 ** z;
      const [x0, x1, y0, y1] = [
        column(bbox[0], n),
        column(bbox[2], n),
        row(bbox[3], n),
        row(bbox[1], n),
      ];
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > WARM_TILES - made) break;
      const tiles: Promise<unknown>[] = [];
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++)
          tiles.push(
            this.layerTile({ id: layerId, version, props: [] }, z, x, y).catch(
              () => null,
            ),
          );
      }
      await Promise.all(tiles);
      made += tiles.length;
    }
  }

  /** A block of glyphs of one of the map fonts, for the labels. The fonts do not change, so a block is fetched once. */
  async glyphs(font: string, range: string): Promise<Tile | null> {
    const key = `font:${font}:${range}`;
    const hit = this.tiles.get(key);
    if (hit !== undefined) {
      return hit;
    }
    const glyphs = await this.fetchTile(
      `/font/${encodeURIComponent(font)}/${range}`,
      true,
    );
    this.remember(key, glyphs);
    return glyphs;
  }

  /** A page of the attribute table: filtered, searched and sorted by the database. */
  async features(
    actor: Actor,
    client: ClientInfo,
    layerId: number,
    query: FeatureQuery,
  ) {
    const view = await this.view(actor, client, layerId);
    const where = this.where(view, query);
    const sort = query.sort ? this.attribute(view, query.sort) : undefined;
    const direction = sql.raw(query.descending ? 'DESC' : 'ASC');
    const order = !sort
      ? sql`f.feature_id DESC`
      : sort.type === 'number'
        ? sql`${numberOf(sort.name)} ${direction} NULLS LAST, f.feature_id`
        : sql`f.properties ->> ${sort.name} ${direction} NULLS LAST, f.feature_id`;
    const filtered = query.filters.length > 0 || !!query.search;
    const [page, total] = await Promise.all([
      this.db.execute<{ id: number; properties: Record<string, unknown> }>(sql`
        SELECT f.feature_id::float8 AS id, f.properties ${this.without(view.hidden)} AS properties
          FROM ${featureTable(view.id, view.surveyed)} f WHERE ${where} ORDER BY ${order} LIMIT ${query.limit} OFFSET ${query.offset}`),
      // Counting stops just past the cap: "more than 10,000 match" is all the table needs to say, and it keeps a
      // search that matches nearly everything as fast as one that matches little.
      filtered
        ? this.db.execute<{ n: number }>(
            sql`SELECT count(*)::float8 AS n FROM (SELECT 1 FROM ${featureTable(view.id, view.surveyed)} f WHERE ${where} LIMIT ${COUNT_CAP + 1}) capped`,
          )
        : Promise.resolve({ rows: [{ n: view.featureCount }] }),
    ]);
    const counted = total.rows[0]!.n;
    return {
      total: Math.min(counted, COUNT_CAP),
      more: counted > COUNT_CAP,
      rows: page.rows,
    };
  }

  /** Everything about one feature, for the information panel: all attributes, its size on the ground, its outline. */
  async feature(
    actor: Actor,
    client: ClientInfo,
    layerId: number,
    featureId: number,
  ) {
    const view = await this.view(actor, client, layerId);
    const { rows } = await this.db.execute<Record<string, unknown>>(sql`
      SELECT f.feature_id::float8 AS id, f.properties ${this.without(view.hidden)} AS properties,
             CASE WHEN f.geom IS NOT NULL THEN ARRAY[ST_XMin(f.geom), ST_YMin(f.geom), ST_XMax(f.geom), ST_YMax(f.geom)] END AS bbox,
             GeometryType(f.geom) AS "geometryType", ST_NPoints(f.geom) AS vertices,
             CASE WHEN ST_Dimension(f.geom) = 2 THEN ST_Area(f.geom::geography) END AS "areaSqM",
             CASE WHEN ST_Dimension(f.geom) = 2 THEN ST_Perimeter(f.geom::geography) WHEN ST_Dimension(f.geom) = 1 THEN ST_Length(f.geom::geography) END AS "lengthM",
             CASE WHEN f.geom IS NOT NULL THEN ARRAY[ST_X(ST_PointOnSurface(f.geom)), ST_Y(ST_PointOnSurface(f.geom))] END AS center,
             CASE WHEN ST_NPoints(f.geom) <= 50000 THEN ST_AsGeoJSON(f.geom, 7)::jsonb END AS geometry
        FROM ${featureTable(layerId, view.surveyed)} f WHERE f.feature_id = ${featureId}`);
    if (!rows[0]) {
      throw new NotFoundException('Feature not found');
    }
    // Where the plot came from and what became of it: sub-plot of, divided into, joined from (who, when).
    const lineage = view.surveyed
      ? await plotLineage(this.db, layerId, featureId)
      : null;
    // A surveyed plot holds the answers to the form's own questions under generated keys (field_7): name them as the
    // published form does, in English and Hindi. Questions read from the file keep the file's own column names.
    const labels = view.surveyed ? await this.formLabels(layerId) : {};
    return {
      ...rows[0],
      layerId,
      layerName: view.name,
      datasetName: view.dataset.name,
      lineage,
      labels,
    };
  }

  /** The own questions of the published form this layer is surveyed with (village form for a village's file), by key. */
  private async formLabels(
    layerId: number,
  ): Promise<Record<string, { label: string; labelHi: string | null }>> {
    const { rows } = await this.db.execute<{
      key: string;
      label: string;
      labelHi: string | null;
    }>(sql`
      SELECT e->>'key' AS key, e->>'label' AS label, e->>'labelHi' AS "labelHi"
        FROM survey.forms f CROSS JOIN LATERAL jsonb_array_elements(f.fields) e
       WHERE f.status = 'PUBLISHED' AND e->>'source' IS DISTINCT FROM 'FILE'
         AND f.survey_type = (SELECT CASE WHEN d.scheme_cd < 0 THEN 'VILLAGE' ELSE 'SCHEME' END
                                FROM gis.layers l JOIN gis.datasets d ON d.dataset_id = l.dataset_id WHERE l.layer_id = ${layerId})`);
    return Object.fromEntries(
      rows.map((row) => [row.key, { label: row.label, labelHi: row.labelHi }]),
    );
  }

  /**
   * What the styling screen needs to build classes for one attribute: its values with their counts (for categories), and
   * for a number its range and the class breaks by equal interval and by quantile.
   */
  async attributeStats(
    actor: Actor,
    client: ClientInfo,
    layerId: number,
    name: string,
    classes: number,
  ) {
    const view = await this.view(actor, client, layerId);
    const attribute = this.attribute(view, name);
    const key = `${layerId}:${view.version}:${classes}:${attribute.name}`;
    const cached = this.stats.get(key);
    if (cached) {
      return cached;
    }
    // Both questions read one attribute of every feature: on a large layer each is worth several database workers, and
    // the two are asked at the same time.
    const numeric =
      attribute.type === 'number' &&
      attribute.min !== undefined &&
      attribute.max !== undefined;
    const fractions = Array.from(
      { length: classes - 1 },
      (_, index) => (index + 1) / classes,
    );
    // The values of an attribute with few different values were counted when the file was imported.
    // A layer with approved survey changes is read as it is now: those counts no longer hold.
    const stored = view.surveyed
      ? null
      : await this.db.execute<{
          values: { value: string | number | boolean; count: number }[] | null;
        }>(
          sql`SELECT attribute_values -> ${attribute.name} AS values FROM gis.layers WHERE layer_id = ${layerId}`,
        );
    const counted = stored?.rows[0]?.values ?? null;
    // An attribute with thousands of different values (an identifier, a name) makes no categories: its most common
    // values were noted when the file was imported, and the layer is not read again for it.
    const [values, breaks] = await Promise.all([
      attribute.distinct > MANY_VALUES
        ? Promise.resolve(attribute.top)
        : counted
          ? Promise.resolve(counted)
          : this.withWorkers<{
              value: string | number | boolean;
              count: number;
            }>(sql`
        SELECT f.properties -> ${attribute.name} AS value, count(*)::float8 AS count
          FROM ${featureTable(layerId, view.surveyed)} f WHERE f.properties ? ${attribute.name}
         GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 250`),
      numeric && classes > 1
        ? this.withWorkers<{ breaks: number[] | null }>(sql`
            SELECT percentile_disc(ARRAY[${sql.join(
              fractions.map((fraction) => sql`${fraction}::float8`),
              sql`, `,
            )}])
                   WITHIN GROUP (ORDER BY v.n) AS breaks
              FROM (SELECT ${numberOf(attribute.name)} AS n FROM ${featureTable(layerId, view.surveyed)} f WHERE f.properties ? ${attribute.name}) v`)
        : Promise.resolve([{ breaks: [] as number[] }]),
    ]);
    const result: Record<string, unknown> = {
      name: attribute.name,
      type: attribute.type,
      distinct: attribute.distinct,
      values,
    };
    if (numeric) {
      const min = attribute.min!;
      const max = attribute.max!;
      Object.assign(result, {
        min,
        max,
        equal: [
          min,
          ...fractions.map((fraction) => min + (max - min) * fraction),
          max,
        ],
        quantile: [min, ...(breaks[0]?.breaks ?? []), max],
      });
    }
    if (this.stats.size > 500) {
      this.stats.clear();
    }
    this.stats.set(key, result);
    return result;
  }

  /** A read that scans a whole layer, run with parallel database workers. */
  private withWorkers<T extends Record<string, unknown>>(
    query: SQL,
  ): Promise<T[]> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('max_parallel_workers_per_gather', '4', true), set_config('parallel_setup_cost', '0', true),
                                  set_config('parallel_tuple_cost', '0', true), set_config('min_parallel_table_scan_size', '0', true)`);
      return (await tx.execute(query)).rows as T[];
    });
  }

  /** The WHERE clause of the attribute table and of an export. Attribute names and values are bound, never spliced in. */
  where(
    view: Pick<LayerView, 'id' | 'attributes' | 'hidden'>,
    query: Pick<FeatureQuery, 'filters' | 'search'>,
  ): SQL {
    const parts: SQL[] = [sql`TRUE`];
    for (const filter of query.filters) {
      const attribute = this.attribute(view, filter.attribute);
      const text = sql`f.properties ->> ${attribute.name}`;
      const typed = (value: unknown) =>
        attribute.type === 'number'
          ? Number(value)
          : attribute.type === 'boolean'
            ? value === true || value === 'true'
            : String(value);
      const equal = () =>
        sql`f.properties @> ${JSON.stringify({ [attribute.name]: typed(filter.value) })}::jsonb`;
      const compare = (operator: string) => {
        if (
          attribute.type !== 'number' ||
          !Number.isFinite(Number(filter.value))
        ) {
          throw new BadRequestException(
            `"${attribute.name}" can be compared with a number only`,
          );
        }
        return sql`${numberOf(attribute.name)} ${sql.raw(operator)} ${Number(filter.value)}`;
      };
      switch (filter.op) {
        case 'eq':
          parts.push(equal());
          break;
        case 'ne':
          parts.push(sql`NOT (${equal()})`);
          break;
        case 'gt':
          parts.push(compare('>'));
          break;
        case 'gte':
          parts.push(compare('>='));
          break;
        case 'lt':
          parts.push(compare('<'));
          break;
        case 'lte':
          parts.push(compare('<='));
          break;
        case 'contains':
          parts.push(
            sql`${text} ILIKE ${`%${escapeLike(String(filter.value ?? ''))}%`}`,
          );
          break;
        case 'empty':
          parts.push(sql`NOT (f.properties ? ${attribute.name})`);
          break;
        case 'not_empty':
          parts.push(sql`f.properties ? ${attribute.name}`);
          break;
      }
    }
    if (query.search) {
      // Any attribute the caller may see holds the text. The first test is one cheap pass over the stored text and throws
      // out almost every row; the second, exact one (values only, visible attributes only) runs on the few that are left.
      const pattern = `%${escapeLike(query.search)}%`;
      parts.push(sql`f.properties::text ILIKE ${pattern}`);
      parts.push(
        sql`EXISTS (SELECT 1 FROM jsonb_each_text(f.properties ${this.without(view.hidden)}) e WHERE e.value ILIKE ${pattern})`,
      );
    }
    return sql.join(parts, sql` AND `);
  }

  /** Reads the filters of a request: a JSON list of { attribute, op, value }. */
  parseFilters(raw: string | undefined): RuleCondition[] {
    if (!raw) {
      return [];
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new BadRequestException('filters is not valid JSON');
    }
    if (!Array.isArray(parsed) || parsed.length > MAX_FILTERS) {
      throw new BadRequestException(
        `filters must be a list of at most ${MAX_FILTERS} conditions`,
      );
    }
    return parsed.map((entry: unknown) => {
      const { attribute, op, value } = (entry ?? {}) as Record<string, unknown>;
      const valueOk =
        value === undefined ||
        ['string', 'number', 'boolean'].includes(typeof value);
      if (
        typeof attribute !== 'string' ||
        typeof op !== 'string' ||
        !OPS.includes(op) ||
        !valueOk ||
        String(value ?? '').length > 500
      ) {
        throw new BadRequestException(
          'A filter needs an attribute, a comparison and a value',
        );
      }
      return { attribute, op, value } as RuleCondition;
    });
  }

  /** `- 'a' - 'b'`: the stored attributes without the ones a policy hides from this caller. */
  without(hidden: string[]): SQL {
    return hidden.length === 0
      ? sql``
      : sql`- ${sql.raw('ARRAY[')}${sql.join(
          hidden.map((name) => sql`${name}`),
          sql`, `,
        )}${sql.raw(']::text[]')}`;
  }

  /** The attributes of a live layer. No access check: for a caller that was already let through (a download link). */
  async attributesOf(layerId: number): Promise<LayerAttribute[]> {
    const { rows } = await this.db.execute<{
      attributes: LayerAttribute[];
      surveyVersion: number;
    }>(
      sql`SELECT attributes, survey_version AS "surveyVersion" FROM gis.layers WHERE layer_id = ${layerId} AND is_live`,
    );
    if (!rows[0]) {
      throw new NotFoundException('This layer is no longer available');
    }
    return rows[0].surveyVersion > 0
      ? surveyAttributes(
          this.db,
          layerId,
          rows[0].surveyVersion,
          rows[0].attributes,
        )
      : rows[0].attributes;
  }

  forget(layerId: number): void {
    for (const key of this.views.keys()) {
      if (key.endsWith(`:${layerId}`)) this.views.delete(key);
    }
  }

  private attribute(
    view: Pick<LayerView, 'attributes'>,
    name: string,
  ): LayerAttribute {
    const attribute = view.attributes.find(
      (candidate) => candidate.name === name,
    );
    if (!attribute) {
      throw new BadRequestException(
        `The layer has no attribute "${name.slice(0, 60)}"`,
      );
    }
    return attribute;
  }

  private hidden(obligations: Record<string, unknown>): string[] {
    const mask = obligations['mask_columns'];
    return Array.isArray(mask)
      ? mask.filter((name): name is string => typeof name === 'string')
      : [];
  }

  private async datasetOf(layerId: number): Promise<number> {
    const { rows } = await this.db.execute<{ id: number }>(
      sql`SELECT dataset_id::int AS id FROM gis.layers WHERE layer_id = ${layerId} AND is_live`,
    );
    if (!rows[0]) {
      throw new NotFoundException('Layer not found');
    }
    return rows[0].id;
  }

  private async changeStyle(
    actor: Actor,
    client: ClientInfo,
    layerId: number,
    event: string,
    make: (attributes: LayerAttribute[], geometry: GeometryType) => LayerStyle,
  ): Promise<{ style: LayerStyle; styleVersion: number }> {
    const datasetId = await this.datasetOf(layerId);
    const saved = await this.access.forDataset(
      actor,
      client,
      datasetId,
      'gis_style.UPDATE',
      async (tx, dataset) => {
        const { rows } = await tx.execute<{
          attributes: LayerAttribute[];
          geometryType: GeometryType;
        }>(sql`
        SELECT attributes, geometry_type AS "geometryType" FROM gis.layers WHERE layer_id = ${layerId} AND is_live FOR UPDATE`);
        const layer = rows[0];
        if (!layer) {
          throw new NotFoundException('Layer not found');
        }
        const style = make(layer.attributes, layer.geometryType);
        const updated = await tx.execute<{ styleVersion: number }>(sql`
        UPDATE gis.layers SET style = ${JSON.stringify(style)}::jsonb, style_version = style_version + 1,
               style_updated_by = ${actor.userId}, style_updated_at = now()
         WHERE layer_id = ${layerId} RETURNING style_version AS "styleVersion"`);
        await this.access.event(
          client,
          actor,
          'DATA',
          event,
          'SUCCESS',
          {
            layerId,
            datasetId,
            dataset: dataset.name,
            renderer: style.renderer.type,
            styleVersion: updated.rows[0]!.styleVersion,
          },
          tx,
        );
        return { style, styleVersion: updated.rows[0]!.styleVersion };
      },
    );
    this.forget(layerId);
    return saved;
  }

  /** Asks the tile server. 204 = nothing there. Layer tiles are taken uncompressed (they are joined, then compressed once); fonts as they come. */
  private fetchTile(path: string, compressed = false): Promise<Tile | null> {
    return new Promise((resolve, reject) => {
      const unavailable = () =>
        reject(
          new ServiceUnavailableException(
            'The map tile service is not available',
          ),
        );
      const request = get(
        `${this.martin}${path}`,
        {
          agent: this.agent,
          headers: { 'accept-encoding': compressed ? 'gzip' : 'identity' },
          timeout: 15_000,
        },
        (response) => {
          if (response.statusCode === 204) {
            response.resume();
            resolve(null);
            return;
          }
          if (response.statusCode !== 200) {
            response.resume();
            unavailable();
            return;
          }
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('end', () => {
            const body = Buffer.concat(chunks);
            resolve(
              body.length === 0
                ? null
                : { body, encoding: response.headers['content-encoding'] },
            );
          });
          response.on('error', unavailable);
        },
      );
      request.on('timeout', () => request.destroy());
      request.on('error', unavailable);
    });
  }
}
