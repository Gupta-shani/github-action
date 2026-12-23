import type { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import type { Actor } from '../../auth/services/admin-transaction.service.js';
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import { GisAccess } from '../../gis/services/gis-access.service.js';
import type {
  ActivityQueryDto,
  LogQueryDto,
  PlotChangesQueryDto,
  SubmissionQueryDto,
} from '../dto/survey.dto.js';
import { CSV_MAX_ROWS, exportSize, streamCsv } from '../csv.js';
import {
  COUNT_CAP,
  FILE_PLACES,
  PLOT_NO,
  placeRights,
  seesRow,
  SURVEY_WHERE,
} from '../survey-place.js';
import { layerIdList, surveyMasks } from '../visible-layers.js';
import {
  SHORT_SEARCH,
  SPARSE_SEARCH,
  SPARSE_SURVEYS,
  foundIds,
  idIn,
  likeOf,
  plotNoMatch,
} from '../search.js';
import type { Tx } from '../../auth/services/auth-audit.service.js';

/** The files, places and kind of change of new, divided and joined plots (a new plot outside every file: NEW_OUTSIDE). */
const PLOT_CHANGE_FROM = sql`
  JOIN gis.layers l ON l.layer_id = s.layer_id
  JOIN gis.datasets d ON d.dataset_id = l.dataset_id
  JOIN access a ON a.node = d.scheme_cd
  CROSS JOIN LATERAL (SELECT CASE WHEN s.kind = 'NEW_PLOT' AND l.source_layer = 'survey' THEN 'NEW_OUTSIDE'
                                  WHEN s.kind = 'NEW_PLOT' THEN 'NEW_IN_FILE' ELSE s.kind END AS change) c`;

/** A choice answer as its label (from the form version the survey was filled in); null for any other answer. */
const choiceLabel = (side: 'old' | 'new') =>
  sql.raw(`(SELECT to_jsonb(o ->> 'label') FROM survey.forms fv CROSS JOIN LATERAL jsonb_array_elements(fv.fields) fl
             CROSS JOIN LATERAL jsonb_array_elements(COALESCE(fl -> 'options', '[]'::jsonb)) o
            WHERE fv.form_id = s.form_id AND fl ->> 'key' = c.key AND o ->> 'value' = c.value ->> '${side}' LIMIT 1)`);

/**
 * The changes of a survey, one per field, plus one "Shape" row when the survey moved, redrew or drew the plot:
 * its area (plots), how far it moved (points), or "redrawn" / "drawn" (lines and new plots).
 */
const CHANGES = sql`CROSS JOIN LATERAL (
          SELECT e.key, e.value FROM jsonb_each(s.changes) e
          UNION ALL
          SELECT '_shape', jsonb_build_object('label', 'Shape', 'changed', true,
                   'old', CASE WHEN s.old_geometry IS NULL THEN NULL
                               WHEN ST_Dimension(s.old_geometry) = 2 THEN to_jsonb(round(ST_Area(s.old_geometry::geography)::numeric, 1) || ' m²')
                               ELSE to_jsonb('old shape'::text) END,
                   'new', CASE WHEN s.kind = 'SPLIT' THEN to_jsonb('split into ' || (jsonb_array_length(s.parts) + 1) || ' plots')
                               WHEN s.kind = 'MERGE' THEN to_jsonb(jsonb_array_length(s.joined) || ' plots merged: '
                                                                  || round(ST_Area(s.new_geometry::geography)::numeric, 1) || ' m²')
                               WHEN ST_Dimension(s.new_geometry) = 2 THEN to_jsonb(round(ST_Area(s.new_geometry::geography)::numeric, 1) || ' m²')
                               WHEN s.kind = 'NEW_PLOT' THEN to_jsonb('drawn ' || lower(GeometryType(s.new_geometry)))
                               WHEN ST_Dimension(s.new_geometry) = 0 AND s.old_geometry IS NOT NULL
                                 THEN to_jsonb('moved ' || round(ST_Distance(s.old_geometry::geography, s.new_geometry::geography)::numeric, 1) || ' m')
                               ELSE to_jsonb('redrawn'::text) END)
           WHERE s.new_geometry IS NOT NULL) c`;

/** The distinct places the survey log names, found by skipping through the log_scheme index (scheme_cd first). */
const LOG_PLACES = sql`
  WITH RECURSIVE p(cd) AS (
    (SELECT scheme_cd FROM survey.log WHERE scheme_cd IS NOT NULL ORDER BY scheme_cd LIMIT 1)
    UNION ALL
    SELECT (SELECT l.scheme_cd FROM survey.log l WHERE l.scheme_cd > p.cd ORDER BY l.scheme_cd LIMIT 1) FROM p WHERE p.cd IS NOT NULL)
  SELECT cd FROM p WHERE cd IS NOT NULL`;

/**
 * The words of a report's search box, for a row of survey `s`: in the survey number, the plot number (only where the caller
 * may see plot numbers: a hidden number must not be found by guessing it), the name of the survey's file, the surveyor's
 * name, or `more`. Every part is asked of the survey row itself (the files and people that match are listed once), so the
 * words are checked while the surveys are read; a part about the joined file made the planner pair every file with every
 * survey first (18 s for the change report at 200,000 surveys).
 */
function wordsIn(
  q: string | undefined,
  plotNoHidden: Set<number>,
  ...more: SQL[]
): SQL {
  const like = likeOf(q);
  if (like === null) return sql`TRUE`;
  const number = /^#?\d{1,15}$/.test(q!.trim())
    ? Number(q!.trim().replace('#', ''))
    : null;
  return sql`(${number === null ? sql`FALSE` : sql`s.submission_id = ${number}`}
           OR (s.layer_id <> ALL(${layerIdList([...plotNoHidden])}) AND ${plotNoMatch(sql`s.plot_no`, q!.trim(), like)})
           OR s.layer_id IN (SELECT fl.layer_id FROM gis.layers fl JOIN gis.datasets fd ON fd.dataset_id = fl.dataset_id WHERE fd.name ILIKE ${like})
           OR s.user_id IN (SELECT su.user_id FROM auth.users su WHERE su.full_name ILIKE ${like})
           ${sql.join(
             more.map((text) => sql` OR ${text} ILIKE ${like}`),
             sql``,
           )})`;
}

/**
 * The words of a report's search box as a condition on survey `s`, chosen by how many surveys hold them. Few (under
 * SPARSE_SURVEYS): those surveys are found first, each part through its own index (survey number, plot_no and changes
 * trigrams, the file's layers, the surveyor), and joined in. Many: they are checked on the way down the newest-first
 * surveys, which meets a page of them at once (SPARSE_SURVEYS). Asked together for few, the planner read all 200,000 surveys (1.6 s);
 * collected first for many, it gathered them all (1 s). `changes` also looks in the labels of the changed fields
 * (survey.submissions.changed_labels, indexed; the change report still checks the label of each change), where a survey with a new
 * shape has its Shape row.
 */
async function surveyWords(
  tx: Tx,
  q: string | undefined,
  plotNoHidden: Set<number>,
  changes: boolean,
): Promise<SQL> {
  const like = likeOf(q);
  if (like === null) return sql`TRUE`;
  const words = q!.trim();
  const number = /^#?\d{1,15}$/.test(words)
    ? Number(words.replace('#', ''))
    : null;
  // The words name the Shape row (it is made from the survey's shapes, so no stored label holds it).
  const shape =
    changes &&
    words.length > SHORT_SEARCH &&
    'shape'.includes(words.toLowerCase());
  // Short words: the numbers exactly and the names, not the labels (see SHORT_SEARCH).
  const long = words.length > SHORT_SEARCH;
  const parts = [
    ...(number === null
      ? []
      : [
          sql`SELECT s.submission_id FROM survey.submissions s WHERE s.submission_id = ${number}`,
        ]),
    sql`SELECT s.submission_id FROM survey.submissions s WHERE ${plotNoMatch(sql`s.plot_no`, words, like)} AND s.layer_id <> ALL(${layerIdList([...plotNoHidden])})`,
    sql`SELECT s.submission_id FROM survey.submissions s JOIN gis.layers fl ON fl.layer_id = s.layer_id
          JOIN gis.datasets fd ON fd.dataset_id = fl.dataset_id WHERE fd.name ILIKE ${like}`,
    sql`SELECT s.submission_id FROM survey.submissions s JOIN auth.users su ON su.user_id = s.user_id WHERE su.full_name ILIKE ${like}`,
    ...(changes && long
      ? [
          sql`SELECT s.submission_id FROM survey.submissions s WHERE s.changed_labels ILIKE ${like}`,
        ]
      : []),
    ...(shape
      ? [
          sql`SELECT s.submission_id FROM survey.submissions s WHERE s.new_geometry IS NOT NULL`,
        ]
      : []),
  ];
  const labels = wordsIn(
    q,
    plotNoHidden,
    ...(changes && long ? [sql`s.changed_labels`] : []),
  );
  const inline = shape
    ? sql`(${labels} OR s.new_geometry IS NOT NULL)`
    : labels;
  const ids = await foundIds(tx, parts, SPARSE_SURVEYS);
  return ids === null ? inline : idIn(sql`s.submission_id`, ids);
}

/**
 * The same rows as CHANGES with only what the filters read (key, label, changed, property), for counting: the before and
 * after of a Shape row measure the shapes on the globe, which only the rows shown need (2.5 s to count 10,000 of them).
 */
const CHANGE_KEYS = sql`CROSS JOIN LATERAL (
          SELECT e.key, e.value FROM jsonb_each(s.changes) e
          UNION ALL
          SELECT '_shape', jsonb_build_object('label', 'Shape', 'changed', true) WHERE s.new_geometry IS NOT NULL) c`;

/** Survey reports, each limited to the places the session works in: changes, surveyor activity, the survey log. */
@Injectable()
export class SurveyReportsService {
  constructor(private readonly access: GisAccess) {}

  /** The rights of the session at each place, worked out once (not per row), for the queries below. */
  private rights(client: ClientInfo): SQL {
    return placeRights(this.access.env(client), FILE_PLACES);
  }

  /** A surveyor reports on their own surveys; someone who may approve at a place reports on everyone's there. */
  private changeWhere(
    actor: Actor,
    q: Partial<SubmissionQueryDto>,
    field?: string,
  ): SQL {
    const where: SQL[] = [
      seesRow(actor.userId, 's.user_id'),
      sql`(c.value ->> 'changed')::boolean`,
    ];
    if (q.status) where.push(sql`s.status = ${q.status}`);
    if (q.schemeCd !== undefined) where.push(sql`s.scheme_cd = ${q.schemeCd}`);
    if (q.userId !== undefined) where.push(sql`s.user_id = ${q.userId}`);
    if (q.flag) where.push(sql`s.flags @> ARRAY[${q.flag}]::text[]`);
    if (q.from) where.push(sql`s.received_at >= ${q.from}::timestamptz`);
    if (q.to) where.push(sql`s.received_at < ${q.to}::timestamptz`);
    if (field) where.push(sql`c.key = ${field}`);
    return sql.join(where, sql` AND `);
  }

  /**
   * The rows of the change report. The page is chosen first from what the filters read (CHANGE_KEYS); the before and after,
   * names and counts are worked out for its rows alone, not for every row skipped on the way to a deep page.
   */
  private changeRows(rights: SQL, where: SQL, limit: number, offset: number) {
    return sql`
      WITH ${rights},
      page AS (
        SELECT s.submission_id, s.received_at, c.key
          FROM survey.submissions s
          ${CHANGE_KEYS}
          JOIN gis.layers l ON l.layer_id = s.layer_id
          JOIN gis.datasets d ON d.dataset_id = l.dataset_id
          JOIN access a ON a.node = d.scheme_cd
         WHERE ${where}
         ORDER BY s.received_at DESC, s.submission_id DESC, c.key
         LIMIT ${limit} OFFSET ${offset})
      SELECT s.submission_id::int AS "submissionId", s.layer_id::int AS "layerId", s.feature_id::float8 AS "featureId", ${PLOT_NO('s')}, d.name AS "fileName",
             ${SURVEY_WHERE('s')}, c.key AS field, c.value ->> 'label' AS label,
             COALESCE(${choiceLabel('old')}, c.value -> 'old') AS old, COALESCE(${choiceLabel('new')}, c.value -> 'new') AS new, u.full_name AS surveyor, s.received_at AS "receivedAt", s.device_time AS "deviceTime",
             ST_Y(s.location) AS lat, ST_X(s.location) AS lon, ST_Y(s.map_location) AS "mapLat", ST_X(s.map_location) AS "mapLon",
             s.distance_m AS "distanceM", s.inside_feature AS inside, s.channel, s.app_version AS "appVersion",
             (SELECT count(*)::int FROM survey.photos p WHERE p.submission_id = s.submission_id) AS photos,
             s.flags, s.status, r.full_name AS reviewer, s.reviewed_at AS "reviewedAt", s.review_channel AS "reviewChannel"
        FROM page
        JOIN survey.submissions s ON s.submission_id = page.submission_id
        ${CHANGES}
        JOIN gis.layers l ON l.layer_id = s.layer_id
        JOIN gis.datasets d ON d.dataset_id = l.dataset_id
        JOIN auth.users u ON u.user_id = s.user_id
        LEFT JOIN auth.users r ON r.user_id = s.reviewed_by
       WHERE c.key = page.key
       ORDER BY page.received_at DESC, page.submission_id DESC, page.key`;
  }

  /**
   * What gis_file.VIEW lets the caller see in the reports, for every file of their places (replaced ones too): `files` leaves
   * out the surveys of files they may not see on the map, `fields` a changed field of a column hidden from them, and
   * `plotNoHidden` are the layers whose plot number is hidden.
   */
  private async masks(
    tx: Tx,
    client: ClientInfo,
  ): Promise<{ files: SQL; fields: SQL; plotNoHidden: Set<number> }> {
    const masks = await surveyMasks(tx, this.access, client);
    return {
      files: sql`s.layer_id <> ALL(${layerIdList(masks.denied)})`,
      fields: sql`NOT COALESCE(jsonb_exists(${JSON.stringify(Object.fromEntries(masks.hidden))}::jsonb -> s.layer_id::text, c.value ->> 'property'), FALSE)`,
      plotNoHidden: new Set(masks.noNumber),
    };
  }

  /** Rows of a layer whose plot number is hidden show no number. */
  private withoutHiddenNo<T extends Record<string, unknown>>(
    rows: T[],
    plotNoHidden: Set<number>,
  ): T[] {
    return plotNoHidden.size
      ? rows.map((row) =>
          plotNoHidden.has(row['layerId'] as number)
            ? { ...row, plotNo: null }
            : row,
        )
      : rows;
  }

  /** Plot changes of a layer whose plot number is hidden name no numbers before or after (as many dashes as plots). */
  private withoutHiddenNumbers<T extends Record<string, unknown>>(
    rows: T[],
    plotNoHidden: Set<number>,
  ): T[] {
    const dashes = (list: unknown) =>
      Array.isArray(list) ? list.map(() => '–') : list;
    return plotNoHidden.size
      ? rows.map((row) =>
          plotNoHidden.has(row['layerId'] as number)
            ? {
                ...row,
                before: dashes(row['before']),
                after: dashes(row['after']),
              }
            : row,
        )
      : rows;
  }

  /** One row per changed field, with who, when, where, device and review. */
  changes(
    actor: Actor,
    client: ClientInfo,
    q: SubmissionQueryDto,
    field?: string,
  ) {
    const rights = this.rights(client);
    return this.access.tx(actor, client, async (tx) => {
      const masks = await this.masks(tx, client);
      const where = sql`${this.changeWhere(actor, q, field)} AND ${masks.files} AND ${masks.fields}
        AND ${wordsIn(q.q, masks.plotNoHidden, sql`c.value ->> 'label'`)}
        AND ${await surveyWords(tx, q.q, masks.plotNoHidden, true)}`;
      const [{ rows }, { rows: total }] = await Promise.all([
        tx
          .execute<Record<string, unknown>>(
            this.changeRows(
              rights,
              where,
              q.pageSize,
              (q.page - 1) * q.pageSize,
            ),
          )
          .then((result) => ({
            rows: this.withoutHiddenNo(result.rows, masks.plotNoHidden),
          })),
        tx.execute<{ n: number }>(sql`
          WITH ${rights}
          SELECT count(*)::int AS n FROM (
            SELECT 1 FROM survey.submissions s ${CHANGE_KEYS}
              JOIN gis.layers l ON l.layer_id = s.layer_id JOIN gis.datasets d ON d.dataset_id = l.dataset_id
              JOIN access a ON a.node = d.scheme_cd WHERE ${where} LIMIT ${COUNT_CAP + 1}) capped`),
      ]);
      return { rows, total: total[0]!.n, page: q.page, pageSize: q.pageSize };
    });
  }

  /**
   * The change report as CSV, streamed (survey.EXPORT at every place it covers is checked row by row through survey.VIEW +
   * EXPORT). Counted first: an export over CSV_MAX_ROWS is refused before anything is read.
   */
  changesCsv(
    actor: Actor,
    client: ClientInfo,
    q: SubmissionQueryDto,
    field?: string,
  ): Promise<Readable> {
    const rights = this.rights(client);
    return streamCsv<Record<string, unknown>>(
      (work) => this.access.tx(actor, client, work),
      async (tx) => {
        const masks = await this.masks(tx, client);
        const where = sql`${this.changeWhere(actor, q, field)} AND a.can_export AND ${masks.files} AND ${masks.fields}
        AND ${wordsIn(q.q, masks.plotNoHidden, sql`c.value ->> 'label'`)}
        AND ${await surveyWords(tx, q.q, masks.plotNoHidden, true)}`;
        const { rows: counted } = await tx.execute<{ n: number }>(sql`
        WITH ${rights}
        SELECT count(*)::int AS n FROM (
          SELECT 1 FROM survey.submissions s ${CHANGE_KEYS}
            JOIN gis.layers l ON l.layer_id = s.layer_id JOIN gis.datasets d ON d.dataset_id = l.dataset_id
            JOIN access a ON a.node = d.scheme_cd WHERE ${where} LIMIT ${CSV_MAX_ROWS + 1}) capped`);
        exportSize(counted[0]!.n);
        await this.access.event(
          client,
          actor,
          'EXPORT',
          'SURVEY_CHANGES_EXPORTED',
          'SUCCESS',
          { rows: counted[0]!.n, filters: { ...q, field } },
          tx,
        );
        const columns = [
          'submissionId',
          'fileName',
          'surveyType',
          'zoneName',
          'schemeName',
          'villageName',
          'featureId',
          'plotNo',
          'label',
          'old',
          'new',
          'surveyor',
          'receivedAt',
          'deviceTime',
          'lat',
          'lon',
          'mapLat',
          'mapLon',
          'distanceM',
          'inside',
          'channel',
          'appVersion',
          'photos',
          'flags',
          'status',
          'reviewer',
          'reviewedAt',
          'reviewChannel',
        ];
        return {
          header: columns,
          queries: [this.changeRows(rights, where, CSV_MAX_ROWS, 0)],
          cells: (row) => {
            const shown = this.withoutHiddenNo([row], masks.plotNoHidden)[0]!;
            return columns.map((column) => shown[column]);
          },
        };
      },
    );
  }

  private plotChangeRows(
    rights: SQL,
    where: SQL,
    limit: number,
    offset: number,
  ) {
    const area = (g: string) =>
      `round(ST_Area(${g}::geography)::numeric, 1)::float8`;
    return sql`
      WITH ${rights}
      SELECT s.submission_id::int AS "submissionId", c.change, s.layer_id::int AS "layerId", s.feature_id::float8 AS "featureId",
             d.name AS "fileName", ${SURVEY_WHERE('s')},
             CASE s.kind WHEN 'SPLIT' THEN jsonb_build_array(n.no)
                         WHEN 'MERGE' THEN (SELECT jsonb_agg(COALESCE(j ->> 'plotNo', j ->> 'featureId')) FROM jsonb_array_elements(s.joined) j)
                         ELSE '[]'::jsonb END AS before,
             CASE s.kind WHEN 'SPLIT' THEN jsonb_build_array(n.no) || (SELECT jsonb_agg(p ->> 'no') FROM jsonb_array_elements(s.parts) p)
                         ELSE jsonb_build_array(s.plot_no) END AS after,
             CASE WHEN s.old_geometry IS NOT NULL THEN ${sql.raw(area('s.old_geometry'))} END AS "areaBefore",
             CASE s.kind WHEN 'SPLIT' THEN jsonb_build_array(${sql.raw(area('s.new_geometry'))})
                                           || (SELECT jsonb_agg(round((p ->> 'areaSqM')::numeric, 1)) FROM jsonb_array_elements(s.parts) p)
                         ELSE jsonb_build_array(${sql.raw(area('s.new_geometry'))}) END AS "areasAfter",
             u.full_name AS surveyor, s.received_at AS "receivedAt", s.status, r.full_name AS reviewer, s.reviewed_at AS "reviewedAt"
        FROM survey.submissions s
        ${PLOT_CHANGE_FROM}
        JOIN auth.users u ON u.user_id = s.user_id
        LEFT JOIN auth.users r ON r.user_id = s.reviewed_by
       CROSS JOIN LATERAL (SELECT COALESCE(s.plot_no, s.feature_id::text) AS no) n
       WHERE ${where}
       ORDER BY s.received_at DESC, s.submission_id DESC
       LIMIT ${limit} OFFSET ${offset}`;
  }

  /** The new, divided and joined plots the caller may see (a surveyor: her own), with the page's filters. */
  private plotChangeWhere(actor: Actor, q: PlotChangesQueryDto): SQL {
    const where: SQL[] = [
      sql`s.kind IN ('NEW_PLOT', 'SPLIT', 'MERGE')`,
      seesRow(actor.userId, 's.user_id'),
    ];
    if (q.change) where.push(sql`c.change = ${q.change}`);
    if (q.status) where.push(sql`s.status = ${q.status}`);
    if (q.schemeCd !== undefined) where.push(sql`s.scheme_cd = ${q.schemeCd}`);
    if (q.userId !== undefined) where.push(sql`s.user_id = ${q.userId}`);
    if (q.from) where.push(sql`s.received_at >= ${q.from}::timestamptz`);
    if (q.to) where.push(sql`s.received_at < ${q.to}::timestamptz`);
    return sql.join(where, sql` AND `);
  }

  /** Every plot a surveyor added, divided or joined: before and after, areas, who, when, status. */
  plotChanges(actor: Actor, client: ClientInfo, q: PlotChangesQueryDto) {
    const rights = this.rights(client);
    return this.access.tx(actor, client, async (tx) => {
      const { files, plotNoHidden } = await this.masks(tx, client);
      const where = sql`${this.plotChangeWhere(actor, q)} AND ${files} AND ${await surveyWords(tx, q.q, plotNoHidden, false)}`;
      const [{ rows }, { rows: total }] = await Promise.all([
        tx
          .execute<Record<string, unknown>>(
            this.plotChangeRows(
              rights,
              where,
              q.pageSize,
              (q.page - 1) * q.pageSize,
            ),
          )
          .then((result) => ({
            rows: this.withoutHiddenNumbers(result.rows, plotNoHidden),
          })),
        tx.execute<{ n: number }>(sql`
          WITH ${rights}
          SELECT count(*)::int AS n FROM (SELECT 1 FROM survey.submissions s ${PLOT_CHANGE_FROM} WHERE ${where} LIMIT ${COUNT_CAP + 1}) capped`),
      ]);
      return { rows, total: total[0]!.n, page: q.page, pageSize: q.pageSize };
    });
  }

  /** The plot changes as CSV, streamed (only from places where the caller may export; counted first like the change report). */
  plotChangesCsv(
    actor: Actor,
    client: ClientInfo,
    q: PlotChangesQueryDto,
  ): Promise<Readable> {
    const rights = this.rights(client);
    return streamCsv<Record<string, unknown>>(
      (work) => this.access.tx(actor, client, work),
      async (tx) => {
        const { files, plotNoHidden } = await this.masks(tx, client);
        const where = sql`${this.plotChangeWhere(actor, q)} AND a.can_export AND ${files} AND ${await surveyWords(tx, q.q, plotNoHidden, false)}`;
        const { rows: counted } = await tx.execute<{ n: number }>(sql`
        WITH ${rights}
        SELECT count(*)::int AS n FROM (SELECT 1 FROM survey.submissions s ${PLOT_CHANGE_FROM} WHERE ${where} LIMIT ${CSV_MAX_ROWS + 1}) capped`);
        exportSize(counted[0]!.n);
        await this.access.event(
          client,
          actor,
          'EXPORT',
          'SURVEY_PLOT_CHANGES_EXPORTED',
          'SUCCESS',
          { rows: counted[0]!.n, filters: q },
          tx,
        );
        const columns = [
          'submissionId',
          'change',
          'fileName',
          'surveyType',
          'zoneName',
          'schemeName',
          'villageName',
          'before',
          'after',
          'areaBefore',
          'areasAfter',
          'surveyor',
          'receivedAt',
          'status',
          'reviewer',
          'reviewedAt',
        ];
        return {
          header: columns,
          queries: [this.plotChangeRows(rights, where, CSV_MAX_ROWS, 0)],
          cells: (row) => {
            const shown = this.withoutHiddenNumbers([row], plotNoHidden)[0]!;
            return columns.map((column) =>
              Array.isArray(shown[column])
                ? (shown[column] as unknown[]).join(' / ')
                : shown[column],
            );
          },
        };
      },
    );
  }

  /**
   * Per surveyor per day: first sign-in, sign-ins, last activity, submissions, flagged, approved, returned or rejected. Newest
   * day first, a page at a time; `q` keeps the surveyors whose name holds the words.
   */
  activity(
    actor: Actor,
    client: ClientInfo,
    from: string,
    to: string,
    q: Pick<ActivityQueryDto, 'q' | 'page' | 'pageSize'>,
  ) {
    const like = likeOf(q.q);
    return this.access.tx(actor, client, async (tx) => {
      const { rows } = await tx.execute<
        Record<string, unknown> & { total: number }
      >(sql`
        WITH ${this.rights(client)},
        mine AS (
          SELECT s.user_id, s.received_at, s.flags, s.status FROM survey.submissions s
            JOIN gis.layers l ON l.layer_id = s.layer_id JOIN gis.datasets d ON d.dataset_id = l.dataset_id
            JOIN access a ON a.node = d.scheme_cd
           WHERE s.received_at >= ${from}::timestamptz AND s.received_at < ${to}::timestamptz
             AND ${seesRow(actor.userId, 's.user_id')}),
        work AS (
          SELECT user_id, (received_at AT TIME ZONE 'Asia/Kolkata')::date AS day, count(*)::int AS sent,
                 count(*) FILTER (WHERE flags <> '{}')::int AS flagged,
                 count(*) FILTER (WHERE status = 'APPROVED')::int AS approved,
                 count(*) FILTER (WHERE status IN ('RETURNED', 'REJECTED'))::int AS refused,
                 min(received_at) AS "firstSent", max(received_at) AS "lastSent"
            FROM mine GROUP BY 1, 2),
        signins AS (
          SELECT user_id, (occurred_at AT TIME ZONE 'Asia/Kolkata')::date AS day, min(occurred_at) FILTER (WHERE event = 'SIGNED_IN') AS "firstSignIn",
                 count(*) FILTER (WHERE event = 'SIGNED_IN')::int AS "signIns", max(occurred_at) AS "lastSeen"
            FROM survey.log WHERE occurred_at >= ${from}::timestamptz AND occurred_at < ${to}::timestamptz
             AND user_id IN (SELECT DISTINCT user_id FROM mine)
           GROUP BY 1, 2)
        SELECT w.user_id::int AS "userId", u.full_name AS surveyor, w.day, si."firstSignIn", COALESCE(si."signIns", 0) AS "signIns",
               GREATEST(si."lastSeen", w."lastSent") AS "lastSeen", w.sent, w.flagged, w.approved, w.refused, w."firstSent", w."lastSent",
               count(*) OVER ()::int AS total
          FROM work w JOIN auth.users u ON u.user_id = w.user_id
          LEFT JOIN signins si ON si.user_id = w.user_id AND si.day = w.day
         WHERE ${like === null ? sql`TRUE` : sql`u.full_name ILIKE ${like}`}
         ORDER BY w.day DESC, u.full_name, w.user_id
         LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize}`);
      // A page past the end has no row to carry the count: count again without the page.
      const total =
        rows[0]?.total ??
        (q.page > 1
          ? await this.activityCount(tx, actor, client, from, to, like)
          : 0);
      return {
        rows: rows.map(({ total: _total, ...row }) => row),
        total,
        page: q.page,
        pageSize: q.pageSize,
      };
    });
  }

  /** How many surveyor-days the activity report has, for a page asked past its end. */
  private async activityCount(
    tx: Tx,
    actor: Actor,
    client: ClientInfo,
    from: string,
    to: string,
    like: string | null,
  ): Promise<number> {
    const { rows } = await tx.execute<{ n: number }>(sql`
      WITH ${this.rights(client)}
      SELECT count(DISTINCT (s.user_id, (s.received_at AT TIME ZONE 'Asia/Kolkata')::date))::int AS n
        FROM survey.submissions s
        JOIN gis.layers l ON l.layer_id = s.layer_id JOIN gis.datasets d ON d.dataset_id = l.dataset_id
        JOIN access a ON a.node = d.scheme_cd
        JOIN auth.users u ON u.user_id = s.user_id
       WHERE s.received_at >= ${from}::timestamptz AND s.received_at < ${to}::timestamptz
         AND ${seesRow(actor.userId, 's.user_id')}
         AND ${like === null ? sql`TRUE` : sql`u.full_name ILIKE ${like}`}`);
    return rows[0]!.n;
  }

  /**
   * The survey log, newest first. Rows about a scheme show only in that scheme's place; form rows show to all who may read the
   * log; other rows of no scheme (sign-ins, changes to many schemes) only when their person's places meet the caller's. Those
   * people are worked out once per query (survey.people_in_session_places, a hashed list), never per row of the log, and
   * not at all for someone placed at the top.
   */
  log(actor: Actor, client: ClientInfo, q: LogQueryDto) {
    // Rights only for the places the log names (not every place there is): read through log_scheme one place at a time, a
    // skip over the index, so 10,000 places cost no more than the few the log holds.
    const rights = placeRights(this.access.env(client), LOG_PLACES);
    const like = likeOf(q.q);
    // The people of the caller's places, read once and only for someone placed below the top: inside the filter the
    // planner priced the function so high that it gave up the index and sorted the whole log for a deep page.
    const people = sql`${rights},
      people AS MATERIALIZED (SELECT p.user_id FROM survey.people_in_session_places() p WHERE NOT (SELECT master.admin_is_global()))`;
    const where: SQL[] = [
      // The rights of the row's place are looked up, not joined: joined, the planner sorted the whole log for a deep page
      // instead of walking the newest-first index.
      sql`(CASE WHEN l.scheme_cd IS NOT NULL THEN COALESCE((SELECT a.can_view FROM access a WHERE a.node = l.scheme_cd), FALSE)
                WHEN l.event IN ('FORM_SAVED', 'FORM_PUBLISHED', 'FORM_DISCARDED') THEN TRUE
                -- Placed at the top (the authority, as master.admin_is_global): everyone placed anywhere meets it. Asked from
                -- the placements directly; people_in_session_places tests every placement against the tree (seconds at
                -- 10,000 people), so only someone placed lower pays for it.
                WHEN (SELECT master.admin_is_global())
                  THEN EXISTS (SELECT 1 FROM master.data_assignment da
                                WHERE da.user_id = l.user_id AND da.status = 'ACTIVE' AND da.valid_from <= now() AND da.valid_upto > now())
                ELSE l.user_id IN (SELECT people.user_id FROM people) END)`,
    ];
    if (q.event) where.push(sql`l.event = ${q.event}`);
    if (q.schemeCd !== undefined) where.push(sql`l.scheme_cd = ${q.schemeCd}`);
    if (q.userId !== undefined) where.push(sql`l.user_id = ${q.userId}`);
    if (q.from) where.push(sql`l.occurred_at >= ${q.from}::timestamptz`);
    if (q.to) where.push(sql`l.occurred_at < ${q.to}::timestamptz`);
    return this.access.forAdmin(
      actor,
      client,
      'survey_log.VIEW',
      async (tx) => {
        if (like !== null) {
          // Words that few rows hold are found first, through their indexes; words that many rows hold (a person's name,
          // an event) are checked on the way down the newest-first log, which meets a page of them at once. Which of the two
          // is asked first, for at most SPARSE_SEARCH rows.
          const ids = await foundIds(
            tx,
            this.logMatches(q.q!, like),
            SPARSE_SEARCH,
          );
          if (ids !== null) {
            where.push(idIn(sql`l.log_id`, ids));
          } else {
            where.push(sql`(l.event ILIKE ${like} OR l.reason ILIKE ${like}
                         OR l.user_id IN (SELECT lu.user_id FROM auth.users lu WHERE lu.full_name ILIKE ${like}))`);
          }
        }
        const filter = sql.join(where, sql` AND `);
        const [{ rows }, { rows: total }] = await Promise.all([
          // The page is chosen first (only the log and the rights); its names are read for its rows alone, not for every
          // row skipped on the way to a deep page.
          tx.execute(sql`
          WITH ${people},
          page AS (
            SELECT l.log_id FROM survey.log l
             WHERE ${filter}
             ORDER BY l.log_id DESC LIMIT ${q.pageSize} OFFSET ${(q.page - 1) * q.pageSize})
          SELECT l.log_id::int AS id, l.occurred_at AS at, l.event, l.scheme_cd AS "schemeCd",
                 master.place_name(l.scheme_cd) AS "schemeName",
                 l.layer_id::int AS "layerId", l.feature_id::float8 AS "featureId", l.submission_id::int AS "submissionId",
                 l.form_id::int AS "formId", u.full_name AS who, ro.role_name AS role, l.channel, l.device_id AS "deviceId",
                 host(l.ip_address) AS ip, l.reason, l.detail
            FROM page JOIN survey.log l ON l.log_id = page.log_id
            LEFT JOIN auth.users u ON u.user_id = l.user_id
            LEFT JOIN master.roles ro ON ro.role_id = l.role_id
           ORDER BY l.log_id DESC`),
          tx.execute<{ n: number }>(sql`
          WITH ${people}
          SELECT count(*)::int AS n FROM (SELECT 1 FROM survey.log l WHERE ${filter} LIMIT ${COUNT_CAP + 1}) capped`),
        ]);
        return { rows, total: total[0]!.n, page: q.page, pageSize: q.pageSize };
      },
    );
  }

  /**
   * The parts of a search of the log: the event or reason, the person (joined, not listed: "zz" named 10,000 people, and a
   * list that long was read through for every row), the survey number. Each uses its own index (log_event_trgm,
   * log_reason_trgm, log_user, log_submission).
   */
  private logMatches(q: string, like: string): SQL[] {
    const number = /^#?\d{1,15}$/.test(q.trim())
      ? Number(q.trim().replace('#', ''))
      : null;
    return [
      sql`SELECT l.log_id FROM survey.log l WHERE l.event ILIKE ${like} OR l.reason ILIKE ${like}`,
      sql`SELECT l.log_id FROM survey.log l JOIN auth.users lu ON lu.user_id = l.user_id WHERE lu.full_name ILIKE ${like}`,
      ...(number === null
        ? []
        : [
            sql`SELECT l.log_id FROM survey.log l WHERE l.submission_id = ${number}`,
          ]),
    ];
  }
}
