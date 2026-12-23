import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../auth/services/admin-transaction.service.js';
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import {
  DATASET_ATTRIBUTES_SQL,
  GisAccess,
} from '../../gis/services/gis-access.service.js';
import { madeId } from '../../survey/services/submissions.service.js';
import {
  FILE_PLACES,
  PLOT_NO,
  placeRights,
  seesRow,
} from '../../survey/survey-place.js';
import { hiddenColumns, hidesPlotNo } from '../../survey/visible-layers.js';

export interface DashboardData {
  zones: { id: string; name: string }[];
  projects: {
    id: string;
    zone: string;
    name: string;
    /** Features of the GIS files of the project the person may see. */
    features: number;
    failedFiles: number;
    /** The middle of those files, for the overview map; null without files. */
    lat: number | null;
    lon: number | null;
  }[];
  /** Surveys of the last year in those projects the person may see (survey.VIEW), newest first. */
  surveys: {
    id: string;
    project: string;
    user: string;
    feature: string;
    /** The GIS file's layer, the plot's id (null: a plot drawn in this survey, not yet approved) and its Plot_No. */
    layer: string;
    plotId: number | null;
    plotNo: string | null;
    /** What the survey did: EDIT a plot, add a NEW_PLOT, divide (SPLIT) or join (MERGE). */
    kind: 'EDIT' | 'NEW_PLOT' | 'SPLIT' | 'MERGE';
    /** When the server received it, in ms. */
    t: number;
    status: 'submitted' | 'approved' | 'returned' | 'rejected';
    /** The returned survey this one was sent again in place of; null for a first survey. */
    resubmits: string | null;
    lat: number;
    lon: number;
  }[];
  surveyors: { id: string; name: string }[];
  /**
   * Registered surveyors: active people whose role may survey (survey.CREATE; the all-actions owner role left out), one row
   * per place given to them in Access management that meets the person's places. Level 1 covers every place.
   */
  registered: { user: string; node: string; level: number }[];
  /** True when there were more surveys than SURVEY_ROWS: only the newest SURVEY_ROWS are in `surveys`. */
  truncated: boolean;
}

const SURVEY_ROWS = 20_000;

/** The group the villages' own files are listed in, after the zones: never added into a zone (they cover the same ground). */
export const VILLAGES_GROUP = 'villages';

/** Where the session works: the person's places from Access management, or the one place chosen in the header. */
const ANCHORS = sql.raw(
  `SELECT node_cd, node_level FROM master.session_places()`,
);

/**
 * What the dashboard shows, limited to the person's own places and everything below them: the zones and projects there,
 * and per project the features of the GIS files the person may see, the files that failed, and where they are. Decided in the database from the
 * verified session, never from what the page asks for.
 */
@Injectable()
export class DashboardService {
  constructor(private readonly access: GisAccess) {}

  get(actor: Actor, client: ClientInfo): Promise<DashboardData> {
    const env = this.access.env(client);
    return this.access.tx(actor, client, async (tx) => {
      // Every zone (level 2) and project (level 3) at or below one of the places; a project's zone names its group.
      const places = await tx.execute<{
        zone: string;
        zoneName: string;
        project: string | null;
        projectName: string | null;
      }>(sql`
        WITH anchors AS (${ANCHORS}),
             places AS (SELECT DISTINCT h.lvl2_cd AS zone_cd, h.lvl2_value AS zone_name, h.lvl3_cd AS project_cd, h.lvl3_value AS project_name
                          FROM master.proj_hier h WHERE h.status = 'ACTIVE' AND h.lvl2_cd IS NOT NULL)
        SELECT p.zone_cd::text AS zone, p.zone_name AS "zoneName",
               CASE WHEN p.project_cd IS NOT NULL AND EXISTS (SELECT 1 FROM anchors a WHERE master.node_under(p.project_cd, a.node_cd, a.node_level))
                    THEN p.project_cd::text END AS project,
               p.project_name AS "projectName"
          FROM places p
         WHERE EXISTS (SELECT 1 FROM anchors a WHERE master.node_under(p.zone_cd, a.node_cd, a.node_level)
                                                  OR (p.project_cd IS NOT NULL AND master.node_under(p.project_cd, a.node_cd, a.node_level)))`);
      // Villages with a file of their own at or below one of the places (a village lies under the places of its schemes).
      const villages = await tx.execute<{ id: string; name: string }>(sql`
        WITH anchors AS (${ANCHORS})
        SELECT v.place_cd::text AS id, v.name FROM gis.villages v
         WHERE v.status = 'ACTIVE'
           AND EXISTS (SELECT 1 FROM gis.datasets d WHERE d.scheme_cd = v.place_cd AND d.status <> 'DELETED')
           AND EXISTS (SELECT 1 FROM anchors a WHERE master.node_under(v.place_cd, a.node_cd, a.node_level))`);
      const ids = [
        ...new Set([
          ...places.rows.flatMap((row) =>
            row.project ? [Number(row.project)] : [],
          ),
          ...villages.rows.map((row) => Number(row.id)),
        ]),
      ];
      const stats = ids.length
        ? await tx.execute<{
            id: string;
            failedFiles: number;
            features: number;
            lat: number | null;
            lon: number | null;
          }>(sql`
            WITH projects AS (SELECT unnest(${sql.raw(`ARRAY[${ids.join(',')}]`)}::int[]) AS project_cd),
                 files AS (
                   SELECT p.project_cd, d.dataset_id, d.status, d.feature_count, d.bbox
                     FROM projects p
                     -- A scheme's own files (a village's file lies "under" its schemes too, but is counted in its village only).
                     JOIN gis.datasets d ON d.status <> 'DELETED'
                                        AND CASE WHEN p.project_cd < 0 THEN d.scheme_cd = p.project_cd
                                                 ELSE d.scheme_cd > 0 AND master.node_under(d.scheme_cd, p.project_cd, 3::smallint) END
                    CROSS JOIN LATERAL (SELECT ${DATASET_ATTRIBUTES_SQL} AS attrs) a
                    WHERE (master.authorize('gis_file.VIEW', d.scheme_cd, a.attrs, ${env}::jsonb)).allowed)
            SELECT p.project_cd::text AS id,
                   (count(f.dataset_id) FILTER (WHERE f.status = 'FAILED'))::int AS "failedFiles",
                   COALESCE(sum(f.feature_count) FILTER (WHERE f.status = 'READY'), 0)::float8 AS features,
                   ST_Y(ST_Centroid(ST_Extent(f.bbox)::geometry)) AS lat, ST_X(ST_Centroid(ST_Extent(f.bbox)::geometry)) AS lon
              FROM projects p LEFT JOIN files f ON f.project_cd = p.project_cd
             GROUP BY p.project_cd`)
        : { rows: [] };
      const surveys = ids.length
        ? await tx.execute<
            DashboardData['surveys'][number] & {
              name: string;
              layerId: number;
            } & Record<string, unknown>
          >(sql`
            WITH ${placeRights(env, FILE_PLACES)}
            SELECT s.submission_id::text AS id, s.scheme_cd::text AS project, s.user_id::text AS user, u.full_name AS name,
                   s.layer_id || ':' || COALESCE(s.feature_id, ${madeId('s.submission_id')}) AS feature,
                   l.name AS layer, s.layer_id::int AS "layerId", s.feature_id::float8 AS "plotId", ${PLOT_NO('s')}, s.kind,
                   (extract(epoch FROM s.received_at) * 1000)::float8 AS t, lower(s.status) AS status,
                   s.resubmits_id::text AS resubmits,
                   -- On the plot (where the surveyor tapped it), not where the phone was: the dot marks the surveyed area.
                   ST_Y(COALESCE(s.map_location, s.location)) AS lat, ST_X(COALESCE(s.map_location, s.location)) AS lon
              FROM survey.submissions s
              JOIN gis.layers l ON l.layer_id = s.layer_id
              JOIN gis.datasets d ON d.dataset_id = l.dataset_id
              JOIN access a ON a.node = d.scheme_cd
              JOIN auth.users u ON u.user_id = s.user_id
             WHERE s.scheme_cd = ANY(${sql.raw(`ARRAY[${ids.join(',')}]`)}::int[])
               AND s.received_at > now() - interval '1 year'
               AND s.location IS NOT NULL  -- a plot changed on the web map (no location) is no field survey
               AND ${seesRow(actor.userId, 's.user_id')}
             ORDER BY s.received_at DESC LIMIT ${SURVEY_ROWS + 1}`)
        : { rows: [] };
      // One row more than shown tells whether the year had more surveys than the dashboard takes.
      const truncated = surveys.rows.length > SURVEY_ROWS;
      const rows = surveys.rows.slice(0, SURVEY_ROWS);
      const surveyors = new Map(rows.map((row) => [row.user, row.name]));
      const registered = await tx.execute<
        DashboardData['registered'][number]
      >(sql`
        WITH anchors AS (${ANCHORS})
        SELECT DISTINCT da.user_id::text AS user, da.node_cd::text AS node, da.node_level::int AS level
          FROM master.data_assignment da
          JOIN auth.users u ON u.user_id = da.user_id AND u.status = 'ACTIVE'
         WHERE da.status = 'ACTIVE' AND da.is_current AND da.valid_from <= now() AND da.valid_upto > now()
           AND EXISTS (SELECT 1 FROM anchors a WHERE master.node_under(da.node_cd, a.node_cd, a.node_level)
                                                    OR master.node_under(a.node_cd, da.node_cd, da.node_level))
           AND EXISTS (SELECT 1
                         FROM master.role_assignments ra
                         JOIN master.roles r ON r.role_id = ra.role_id AND r.is_active AND NOT r.all_actions
                         JOIN master.role_resource_mapping rrm ON rrm.role_id = ra.role_id
                         JOIN master.resource_action_mapping m ON m.resource_action_mapping_id = rrm.resource_action_mapping_id
                              AND m.mapping_code = 'survey.CREATE' AND m.is_active
                        WHERE ra.user_id = da.user_id AND ra.valid_during @> now())`);
      // A plot number hidden from the person on the map (mask_columns) stays hidden on the dashboard.
      const hidden = await hiddenColumns(tx, this.access, client, [
        ...new Set(rows.map((row) => row.layerId)),
      ]);
      const byId = new Map(stats.rows.map((row) => [row.id, row]));
      const zones = new Map(places.rows.map((row) => [row.zone, row.zoneName]));
      const place = (id: string) => {
        const {
          failedFiles = 0,
          features = 0,
          lat = null,
          lon = null,
        } = byId.get(id) ?? {};
        return { failedFiles, features, lat, lon };
      };
      return {
        zones: [
          ...[...zones]
            .map(([id, name]) => ({ id, name }))
            .sort((a, b) => a.name.localeCompare(b.name)),
          ...(villages.rows.length
            ? [{ id: VILLAGES_GROUP, name: 'Villages' }]
            : []),
        ],
        projects: [
          ...places.rows
            .filter((row) => row.project)
            .map((row) => ({
              id: row.project!,
              zone: row.zone,
              name: row.projectName!,
              ...place(row.project!),
            })),
          ...villages.rows.map((row) => ({
            id: row.id,
            zone: VILLAGES_GROUP,
            name: row.name,
            ...place(row.id),
          })),
        ].sort((a, b) => a.name.localeCompare(b.name)),
        surveys: rows.map(({ name: _name, layerId, ...survey }) =>
          hidesPlotNo(hidden.get(layerId) ?? [])
            ? { ...survey, plotNo: null }
            : survey,
        ),
        surveyors: [...surveyors]
          .map(([id, name]) => ({ id, name }))
          .sort((a, b) => a.name.localeCompare(b.name)),
        registered: registered.rows,
        truncated,
      };
    });
  }
}
