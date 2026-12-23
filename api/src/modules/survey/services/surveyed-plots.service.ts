import type { Readable } from 'node:stream';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import type { Actor } from '../../auth/services/admin-transaction.service.js';
import type { Tx } from '../../auth/services/auth-audit.service.js';
import { GisAccess } from '../../gis/services/gis-access.service.js';
import { StorageService } from '../../gis/services/storage.service.js';
import { featureTable } from '../../gis/services/layers.service.js';
import { exportSize, streamCsv } from '../csv.js';
import { buildXlsx } from '../xlsx.js';
import { SHORT_SEARCH, plotNoMatch as plotNoAs } from '../search.js';
import type {
  FormType,
  PlaceKind,
  PlotListQueryDto,
} from '../dto/survey.dto.js';
import { type FormField, fieldsOfFile, propertyOf } from '../form-rules.js';
import {
  PLOT_NO_KEYS,
  type VillageScheme,
  plotNoAt,
  plotNoOf,
  publishedFields,
} from '../survey-place.js';
import {
  type PlotLayer,
  filesAttributes,
  hidesPlotNo,
  maxRowsOf,
  visibleLayers,
} from '../visible-layers.js';
import { SubmissionsService } from './submissions.service.js';

/** The not-surveyed tab counts every visible file at once; past this many files it asks for a scheme or a file first. */
const MAX_LAYERS = 300;

/**
 * A plot counts as surveyed once a survey of that plot itself (from the app) was approved and it is still on the map. A
 * sub-plot cut from another starts with its parent's values, so it counts only after its own survey; a change made on the
 * web map surveys nothing (applyApproval keeps last_surveyed_id so).
 */
const SURVEYED = (fs: string) =>
  sql.raw(
    `COALESCE(${fs}.last_surveyed_id IS NOT NULL AND ${fs}.gone_submission_id IS NULL, FALSE)`,
  );

/** Plot numbers highest first, by number (10 before 2), then as text (45.1 before 45). */
const NUMBER_ORDER = (no: string) =>
  sql.raw(
    `NULLIF(substring(${no} from '^[0-9]{1,15}'), '')::numeric DESC NULLS LAST, ${no} DESC`,
  );

type SurveyedRow = {
  layerId: number;
  featureId: number;
  plotNo: string | null;
  submissionId: number;
  visitNo: number;
  surveyedAt: string;
  surveyor: string;
  approvedBy: string | null;
  approvedAt: string | null;
  reviewChannel: string | null;
  newerSurvey: string | null;
  madeBy: string | null;
  parentNo: string | null;
  photos: number;
};

/** One cut, join or new plot: the survey that did it. */
type ChangedRow = {
  layerId: number;
  /** The plot it made (the joined plot, the cut plot, the new plot); null while a new plot is not yet on the map. */
  featureId: number | null;
  submissionId: number;
  kind: 'NEW_PLOT' | 'SPLIT' | 'MERGE';
  status: string;
  plotNo: string | null;
  /** Join: the plots that were joined. */
  joined: { plotNo: string | null; featureId: number }[] | null;
  /** Cut: the numbers of the new parts. */
  parts: string[] | null;
  changedAt: string;
  changedBy: string;
  approvedBy: string | null;
};

type PendingRow = {
  layerId: number;
  featureId: number;
  plotNo: string | null;
  plotStatus: string | null;
  subPlot: boolean;
  parentNo: string | null;
};

/** The most plots, and the most photos, one Excel export holds: the file is built in memory with its photos. */
const EXCEL_MAX_ROWS = 10_000;
const EXCEL_MAX_PHOTOS = 30_000;

/** Names joined for one cell, each once ("A, B"); null for none. */
const joinNames = (names: (string | null)[]): string | null =>
  [...new Set(names.filter((name) => name))].join(', ') || null;

/** A village survey's own zone and scheme (the scheme the surveyor had open), as stored with it; null when not known. */
type MadeIn = { surveyZone?: string | null; surveyScheme?: string | null };
const MADE_IN =
  sql.raw(`(SELECT h.lvl2_value FROM master.proj_hier h WHERE h.lvl2_cd = s.zone_cd LIMIT 1) AS "surveyZone",
             CASE WHEN s.parent_scheme_cd IS NOT NULL THEN master.place_name(s.parent_scheme_cd) END AS "surveyScheme"`);

/**
 * Where a plot is: a scheme's file, its zone and scheme; a village's own file, its village and the zone and scheme its survey
 * was made in (`made`), or without one the schemes (with their zones) the village lies in.
 */
const namesOf = (layer: PlotLayer, made: MadeIn = {}) => {
  if (!layer.village)
    return {
      zoneName: layer.zoneName,
      schemeName: layer.schemeName,
      villageName: null,
    };
  if (made.surveyScheme)
    return {
      zoneName: made.surveyZone ?? null,
      schemeName: made.surveyScheme,
      villageName: layer.schemeName,
    };
  return {
    zoneName: joinNames(layer.parents.map((one) => one.zoneName)),
    schemeName: joinNames(layer.parents.map((one) => one.name)),
    villageName: layer.schemeName,
  };
};

/** The schemes files lie in: a scheme's file, its own; a village's own file, the schemes the village lies in. */
const schemesOf = (layers: PlotLayer[]): VillageScheme[] =>
  layers.flatMap((layer) =>
    layer.village
      ? layer.parents
      : [
          {
            schemeCd: layer.schemeCd,
            name: layer.schemeName,
            zoneCd: layer.zoneCd,
            zoneName: layer.zoneName,
          },
        ],
  );

/** The place columns of an export: zone, scheme (and village, for a village's own file) and file. */
const PLACE_HEADER: Record<PlaceKind, string[]> = {
  scheme: ['Zone', 'Scheme', 'File'],
  village: ['Zone', 'Scheme', 'Village', 'File'],
};
const placeOf = (layer: PlotLayer, made: MadeIn = {}) => {
  const names = namesOf(layer, made);
  return [
    names.zoneName,
    names.schemeName,
    ...(layer.village ? [names.villageName] : []),
    layer.fileName,
  ];
};

/** The files of one kind: schemes' files, or villages' own files. The two cover the same ground, so they are never mixed. */
const ofKind = (layers: PlotLayer[], kind: PlaceKind): PlotLayer[] =>
  layers.filter((layer) => layer.village === (kind === 'village'));

const LIKE = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

/** The search on a plot number: exactly that number (any case) when short, else anywhere in it (search.ts). */
const plotNoMatch = (no: SQL, search: string): SQL =>
  plotNoAs(no, search, LIKE(search));

/**
 * The surveyed plots page: every plot with an approved survey (one row per plot, its approved values), and every plot not
 * surveyed yet. Limited like every survey report: places where the caller has survey.VIEW and may see the file on the
 * map; a surveyor sees the surveyed plots they surveyed, someone who may approve there sees all. Columns a role may not
 * see on the map (mask_columns) are left out here too.
 */
@Injectable()
export class SurveyedPlotsService {
  constructor(
    private readonly access: GisAccess,
    private readonly submissions: SubmissionsService,
    private readonly storage: StorageService,
  ) {}

  /**
   * One page of a tab of one kind (schemes or villages), the tabs' counts for the chosen place, the places and files to choose
   * from, and how many plots each kind has surveyed (null: the caller sees no file of that kind).
   */
  list(actor: Actor, client: ClientInfo, q: PlotListQueryDto) {
    return this.access.tx(actor, client, async (tx) => {
      const visible = await visibleLayers(tx, this.access, client);
      const all = ofKind(visible, q.kind);
      const chosen = this.chosen(all, q);
      const offset = (q.page - 1) * q.pageSize;
      const ids = `{${chosen.map((layer) => layer.layerId).join(',')}}`;
      const tooMany = chosen.length > MAX_LAYERS;
      const search = q.q?.trim() || undefined;
      // Plots not surveyed, per file: for the tab count (place only) and, with a search, for the not-surveyed tab's pages.
      const notSurveyed = tooMany
        ? null
        : await this.pendingCounts(tx, chosen, undefined);
      const pending = notSurveyed && sum(notSurveyed);
      const searched =
        q.tab === 'pending' && search
          ? await this.pendingCounts(tx, chosen, search)
          : notSurveyed;
      // The page count follows every filter of the tab; the tab counts follow only the place.
      const filteredTotal =
        q.tab === 'surveyed'
          ? search || q.from || q.to
            ? this.count(tx, this.surveyedQuery(actor, chosen, q))
            : null
          : q.tab === 'changed'
            ? null
            : search
              ? sum(searched!)
              : null;
      const sideCount = (kind: PlaceKind) => {
        const layers = ofKind(visible, kind);
        return layers.length === 0
          ? null
          : this.count(tx, this.surveyedQuery(actor, layers, {}));
      };
      const [rows, surveyed, done, schemeSide, villageSide, narrowed] =
        await Promise.all([
          q.tab === 'surveyed'
            ? this.surveyedRows(tx, actor, chosen, q, q.pageSize, offset)
            : q.tab === 'changed'
              ? this.changedRows(tx, actor, chosen, q, q.pageSize, offset)
              : this.pendingRows(
                  tx,
                  chosen,
                  this.mustCount(searched),
                  search,
                  q.pageSize,
                  offset,
                ),
          this.count(tx, this.surveyedQuery(actor, chosen, {})),
          // Progress counts every surveyed plot of the chosen files, whoever surveyed it (a number, no plot is shown).
          tx.execute<{
            n: number;
          }>(sql`SELECT count(*)::int AS n FROM survey.feature_state fs
                                       WHERE fs.layer_id = ANY(${ids}::bigint[]) AND ${SURVEYED('fs')}`),
          sideCount('scheme'),
          sideCount('village'),
          filteredTotal,
        ]);
      const surveyedAll = done.rows[0]!.n;
      const changed = await this.count(
        tx,
        this.changedQuery(actor, chosen, {}),
      );
      return {
        rows,
        total:
          q.tab === 'changed'
            ? await this.count(tx, this.changedQuery(actor, chosen, q))
            : (narrowed ?? (q.tab === 'surveyed' ? surveyed : (pending ?? 0))),
        page: q.page,
        pageSize: q.pageSize,
        counts: { surveyed, pending, changed },
        // All plots = surveyed + not surveyed, both counted; the files' plot counts only when there are too many files to count.
        progress: {
          surveyed: surveyedAll,
          total:
            pending === null
              ? chosen.reduce((sum, layer) => sum + layer.featureCount, 0)
              : surveyedAll + pending,
        },
        kinds: { scheme: schemeSide, village: villageSide },
        zones: [
          ...new Map(
            schemesOf(all)
              .filter((one) => one.zoneCd !== null)
              .map((one) => [
                one.zoneCd,
                { zoneCd: one.zoneCd!, name: one.zoneName },
              ]),
          ).values(),
        ],
        // The schemes; on the villages side the schemes the villages lie in.
        schemes: [
          ...new Map(
            schemesOf(all).map((one) => [
              one.schemeCd,
              { schemeCd: one.schemeCd, zoneCd: one.zoneCd, name: one.name },
            ]),
          ).values(),
        ],
        // The villages side only: each village (by its place code) with the schemes it lies in.
        villages: [
          ...new Map(
            all
              .filter((layer) => layer.village)
              .map((layer) => [
                layer.schemeCd,
                {
                  villageCd: layer.schemeCd,
                  name: layer.schemeName,
                  schemeCds: layer.parents.map((one) => one.schemeCd),
                },
              ]),
          ).values(),
        ],
        files: all.map((layer) => ({
          layerId: layer.layerId,
          schemeCd: layer.schemeCd,
          name: layer.fileName,
        })),
      };
    });
  }

  /**
   * The plots not surveyed yet as CSV, from the files where the caller may export, streamed as it is read.
   */
  csv(
    actor: Actor,
    client: ClientInfo,
    q: PlotListQueryDto,
  ): Promise<Readable> {
    if (q.tab !== 'pending')
      throw new BadRequestException(
        'Only the plots not surveyed can be exported as CSV',
      );
    return streamCsv<PendingRow>(
      (work) => this.access.tx(actor, client, work),
      async (tx) => {
        const { chosen, byId } = await this.exportable(tx, client, q);
        const search = q.q?.trim() || undefined;
        // Counted per file before anything is read: an export over the total or a file's cap is refused and reads no rows.
        const counts = await this.pendingCounts(tx, chosen, search);
        await this.exportChecked(tx, actor, client, q, counts, byId);
        // Newest file first, each highest plot number first (as the tab lists them).
        return {
          header: ['Plot', ...PLACE_HEADER[q.kind], 'Status'],
          queries: byLayer(chosen)
            .filter((layer) => (counts.get(layer.layerId) ?? 0) > 0)
            .map((layer) =>
              pendingSelect(
                sql`SELECT * FROM (${this.pendingOf(layer, search)}) p`,
              ),
            ),
          cells: (row) => {
            const layer = byId.get(row.layerId)!;
            return [
              this.plotNo(row, layer),
              ...placeOf(layer),
              pendingLabel(row),
            ];
          },
        };
      },
    );
  }

  /**
   * The surveyed plots as an Excel file: a column per form question, and the photos of each plot's approved survey shown
   * in the cells (shrunk), one column per photo. A row holds only what the caller may see, as on the page.
   */
  xlsx(actor: Actor, client: ClientInfo, q: PlotListQueryDto): Promise<Buffer> {
    if (q.tab !== 'surveyed')
      throw new BadRequestException(
        'Only the surveyed plots can be exported as Excel',
      );
    type Row = SurveyedRow &
      MadeIn & {
        values: Record<string, unknown> | null;
        lat: number | null;
        lon: number | null;
        photoKeys: string[] | null;
      };
    return buildXlsx<Row>(
      (work) => this.access.tx(actor, client, work),
      async (tx) => {
        const { chosen, byId } = await this.exportable(tx, client, q);
        const from = this.surveyedQuery(actor, chosen, q);
        const counts = new Map(
          (
            await tx.execute<{ layerId: number; n: number }>(sql`
        SELECT fs.layer_id::int AS "layerId", count(*)::int AS n ${from} GROUP BY 1`)
          ).rows.map((row) => [row.layerId, row.n]),
        );
        await this.exportChecked(tx, actor, client, q, counts, byId);
        // The file is built in memory with its photos, so their number is limited as well as the rows.
        const {
          rows: [photos],
        } = await tx.execute<{ most: number; total: number }>(sql`
        SELECT COALESCE(max(n), 0)::int AS most, COALESCE(sum(n), 0)::int AS total
          FROM (SELECT (SELECT count(*) FROM survey.photos p WHERE p.submission_id = s.submission_id) AS n ${from}) x`);
        if (photos!.total > EXCEL_MAX_PHOTOS) {
          throw new BadRequestException(
            `More than ${EXCEL_MAX_PHOTOS.toLocaleString('en-IN')} photos: narrow the filters (zone, scheme, file or dates) and download again`,
          );
        }
        const fields = await this.formFields(
          tx,
          q.kind === 'village' ? 'VILLAGE' : 'SCHEME',
        );
        // Each file's own columns: a question reads its file's column, whatever its capitals (see fieldsOfFile).
        const columns = await filesAttributes(tx, [...byId.keys()]);
        const fieldsOf = new Map(
          [...byId.keys()].map((id) => [
            id,
            fieldsOfFile(fields, columns.get(id) ?? null),
          ]),
        );
        return {
          sheet: 'Surveyed Data',
          header: [
            'Plot',
            ...PLACE_HEADER[q.kind],
            'Visit no.',
            'Surveyed on (IST)',
            'Surveyor',
            'Approved by',
            'Approved on (IST)',
            'Plot point latitude',
            'Plot point longitude',
            ...fields.map((field) => field.label),
          ],
          photoColumns: photos!.most,
          queries: [
            this.surveyedSelect(
              from,
              sql`
          fs.current_values AS values, ST_Y(s.map_location) AS lat, ST_X(s.map_location) AS lon,
          (SELECT array_agg(p.storage_key ORDER BY p.photo_id) FROM survey.photos p WHERE p.submission_id = s.submission_id) AS "photoKeys"`,
            ),
          ],
          cells: (row) => {
            const layer = byId.get(row.layerId)!;
            return [
              this.plotNo(row, layer),
              ...placeOf(layer, row),
              row.visitNo,
              row.surveyedAt,
              row.surveyor,
              row.approvedBy ?? 'Automatic',
              row.approvedAt,
              row.lat,
              row.lon,
              ...(fieldsOf.get(row.layerId) ?? fields).map((field) =>
                answer(field, row.values ?? {}, layer.hidden),
              ),
            ];
          },
          photoKeys: (row) => row.photoKeys ?? [],
          read: async (key) => {
            const chunks: Buffer[] = [];
            for await (const chunk of await this.storage.get(key))
              chunks.push(chunk as Buffer);
            return Buffer.concat(chunks);
          },
        };
      },
    );
  }

  /**
   * The files where the caller may export surveys (survey.EXPORT) and the file itself (gis_file.EXPORT, as the map's
   * export): its answers are the file's attributes. A policy's row cap (max_rows) of either holds for each file.
   */
  private async exportable(tx: Tx, client: ClientInfo, q: PlotListQueryDto) {
    const wanted = this.chosen(
      ofKind(await visibleLayers(tx, this.access, client), q.kind),
      q,
    ).filter((layer) => layer.canExport);
    const decisions = await this.access.decideEach(
      tx,
      client,
      'gis_file.EXPORT',
      wanted.map((layer) => ({ ...layer.dataset, key: layer.layerId })),
    );
    const chosen = wanted.flatMap((layer) => {
      const decision = decisions.get(layer.layerId)!;
      if (!decision.allowed) return [];
      const caps = [layer.maxRows, maxRowsOf(decision)].filter(
        (cap): cap is number => cap !== null,
      );
      return [{ ...layer, maxRows: caps.length ? Math.min(...caps) : null }];
    });
    if (wanted.length > 0 && chosen.length === 0)
      throw new ForbiddenException(
        'You may not export the plots of these files',
      );
    return {
      chosen,
      byId: new Map(chosen.map((layer) => [layer.layerId, layer])),
    };
  }

  /** Refuses an export over its size limit or a file's cap, then records it; nothing was read before this. */
  private async exportChecked(
    tx: Tx,
    actor: Actor,
    client: ClientInfo,
    q: PlotListQueryDto,
    counts: Map<number, number>,
    byId: Map<number, PlotLayer>,
  ) {
    exportSize(sum(counts), q.tab === 'surveyed' ? EXCEL_MAX_ROWS : undefined);
    perFileCap(counts, byId);
    const { page: _page, pageSize: _size, ...filters } = q;
    await this.access.event(
      client,
      actor,
      'EXPORT',
      'SURVEYED_PLOTS_EXPORTED',
      'SUCCESS',
      { rows: sum(counts), filters },
      tx,
    );
  }

  /**
   * A plot's page: the plot as SubmissionsService.plot answers it (file, place and masks checked there), its number as
   * shown, and the published form's questions so the page can name each value and show choices by their label.
   */
  plot(actor: Actor, client: ClientInfo, layerId: number, featureId: number) {
    return this.access.tx(actor, client, async (tx) => {
      const { plot, hidden } = await this.submissions.plotIn(
        tx,
        actor,
        client,
        layerId,
        featureId,
      );
      return {
        ...plot,
        // The values hold no plot number when it is hidden from the caller.
        plotNo: plotNoIn(plot.values) || `#${featureId}`,
        fields: fieldsOfFile(
          await this.formFields(tx, plot.formType),
          plot.fileAttributes,
        )
          .filter((field) => !hidden.includes(propertyOf(field)))
          .map((field) => ({
            property: propertyOf(field),
            label: field.label,
            labelHi: field.labelHi ?? null,
            options: field.options ?? null,
          })),
      };
    });
  }

  /** The files of the chosen place: a village's own file lies in a zone or scheme when the village does. */
  private chosen(
    layers: PlotLayer[],
    q: Pick<PlotListQueryDto, 'zoneCd' | 'schemeCd' | 'villageCd' | 'layerId'>,
  ): PlotLayer[] {
    return layers.filter(
      (layer) =>
        (q.zoneCd === undefined ||
          schemesOf([layer]).some((one) => one.zoneCd === q.zoneCd)) &&
        (q.schemeCd === undefined ||
          schemesOf([layer]).some((one) => one.schemeCd === q.schemeCd)) &&
        (q.villageCd === undefined || layer.schemeCd === q.villageCd) &&
        (q.layerId === undefined || layer.layerId === q.layerId),
    );
  }

  /**
   * FROM and WHERE of the changed tab: one row per survey that cut a plot, joined plots or added a new one (as a
   * surveyor counts them, not per plot involved). Limited like the surveyed tab: places the caller approves in, or their own.
   */
  private changedQuery(
    actor: Actor,
    layers: PlotLayer[],
    q: Partial<PlotListQueryDto>,
  ): SQL {
    const ids = (list: PlotLayer[]) =>
      `{${list.map((layer) => layer.layerId).join(',')}}`;
    const where: SQL[] = [
      sql`s.layer_id = ANY(${ids(layers)}::bigint[])`,
      sql`s.kind IN ('NEW_PLOT', 'SPLIT', 'MERGE')`,
      sql`(s.layer_id = ANY(${ids(layers.filter((layer) => layer.canApprove))}::bigint[]) OR s.user_id = ${actor.userId})`,
    ];
    if (q.from) where.push(sql`s.received_at >= ${q.from}::timestamptz`);
    if (q.to) where.push(sql`s.received_at < ${q.to}::timestamptz`);
    if (q.q?.trim()) {
      const like = LIKE(q.q.trim());
      const numbered = ids(
        layers.filter((layer) => !hidesPlotNo(layer.hidden)),
      );
      where.push(
        sql`((s.layer_id = ANY(${numbered}::bigint[]) AND ${plotNoMatch(sql`s.plot_no`, q.q.trim())}) OR u.full_name ILIKE ${like})`,
      );
    }
    return sql`
      FROM survey.submissions s
      JOIN auth.users u ON u.user_id = s.user_id
     WHERE ${sql.join(where, sql` AND `)}`;
  }

  private async changedRows(
    tx: Tx,
    actor: Actor,
    layers: PlotLayer[],
    q: PlotListQueryDto,
    limit: number,
    offset: number,
  ) {
    const byId = new Map(layers.map((layer) => [layer.layerId, layer]));
    const ist = (column: string) =>
      sql.raw(
        `to_char(${column} AT TIME ZONE 'Asia/Kolkata', 'DD/MM/YYYY HH24:MI')`,
      );
    const { rows } = await tx.execute<ChangedRow & MadeIn>(sql`
      SELECT s.layer_id::int AS "layerId",
             COALESCE(CASE WHEN s.kind <> 'SPLIT' THEN (SELECT x.feature_id FROM survey.feature_state x
                                      WHERE x.layer_id = s.layer_id AND x.origin_submission_id = s.submission_id LIMIT 1) END, s.feature_id)::float8 AS "featureId",
             s.submission_id::int AS "submissionId", s.kind, s.status, s.plot_no AS "plotNo", s.joined,
             (SELECT array_agg(p->>'no' ORDER BY ord) FROM jsonb_array_elements(s.parts) WITH ORDINALITY AS t(p, ord)) AS parts,
             ${ist('s.received_at')} AS "changedAt", u.full_name AS "changedBy",
             (SELECT r.full_name FROM auth.users r WHERE r.user_id = s.reviewed_by) AS "approvedBy", ${MADE_IN}
        ${this.changedQuery(actor, layers, q)}
       ORDER BY s.received_at DESC, s.submission_id DESC LIMIT ${limit} OFFSET ${offset}`);
    return rows.map(({ surveyZone, surveyScheme, ...row }) => {
      const hidesNo = hidesPlotNo(byId.get(row.layerId)!.hidden);
      const layer = byId.get(row.layerId)!;
      return {
        ...row,
        plotNo: hidesNo ? null : row.plotNo,
        joined: hidesNo
          ? (row.joined?.map((plot) => ({ ...plot, plotNo: null })) ?? null)
          : row.joined,
        parts: hidesNo ? null : row.parts,
        fileName: layer.fileName,
        ...namesOf(layer, { surveyZone, surveyScheme }),
      };
    });
  }

  /** FROM and WHERE of the surveyed tab: the latest approved survey of each surveyed plot. */
  private surveyedQuery(
    actor: Actor,
    layers: PlotLayer[],
    q: Partial<PlotListQueryDto>,
  ): SQL {
    const ids = (list: PlotLayer[]) =>
      `{${list.map((layer) => layer.layerId).join(',')}}`;
    const where: SQL[] = [
      sql`fs.layer_id = ANY(${ids(layers)}::bigint[])`,
      SURVEYED('fs'),
      sql`(fs.layer_id = ANY(${ids(layers.filter((layer) => layer.canApprove))}::bigint[]) OR s.user_id = ${actor.userId})`,
    ];
    if (q.from) where.push(sql`s.received_at >= ${q.from}::timestamptz`);
    if (q.to) where.push(sql`s.received_at < ${q.to}::timestamptz`);
    if (q.q?.trim()) {
      // A plot number hidden from the caller is not searched either (the search would reveal it by trial).
      const like = LIKE(q.q.trim());
      const numbered = ids(
        layers.filter((layer) => !hidesPlotNo(layer.hidden)),
      );
      where.push(
        sql`((fs.layer_id = ANY(${numbered}::bigint[]) AND ${plotNoMatch(plotNoOf('fs.current_values'), q.q.trim())}) OR u.full_name ILIKE ${like})`,
      );
    }
    return sql`
      FROM survey.feature_state fs
      JOIN survey.submissions s ON s.submission_id = fs.last_surveyed_id
      JOIN auth.users u ON u.user_id = s.user_id
     WHERE ${sql.join(where, sql` AND `)}`;
  }

  private surveyedSelect(from: SQL, extra?: SQL): SQL {
    const ist = (column: string) =>
      sql.raw(
        `to_char(${column} AT TIME ZONE 'Asia/Kolkata', 'DD/MM/YYYY HH24:MI')`,
      );
    return sql`
      SELECT fs.layer_id::int AS "layerId", fs.feature_id::float8 AS "featureId", ${plotNoOf('fs.current_values')} AS "plotNo",
             s.submission_id::int AS "submissionId", s.visit_no AS "visitNo", ${ist('s.received_at')} AS "surveyedAt",
             u.full_name AS surveyor, (SELECT r.full_name FROM auth.users r WHERE r.user_id = s.reviewed_by) AS "approvedBy",
             ${ist('s.reviewed_at')} AS "approvedAt", s.review_channel AS "reviewChannel",
             CASE WHEN fs.last_submission_id <> fs.last_approved_id THEN fs.status END AS "newerSurvey",
             (SELECT o.kind FROM survey.submissions o WHERE o.submission_id = fs.origin_submission_id) AS "madeBy",
             (SELECT ${plotNoOf('pf.current_values')} FROM survey.feature_state pf
               WHERE pf.layer_id = fs.layer_id AND pf.feature_id = fs.parent_feature_id) AS "parentNo",
             (SELECT count(*)::int FROM survey.photos p WHERE p.submission_id = s.submission_id) AS photos, ${MADE_IN}
             ${extra ? sql`, ${extra}` : sql``}
      ${from}
      ORDER BY s.received_at DESC, fs.layer_id, fs.feature_id`;
  }

  private async surveyedRows(
    tx: Tx,
    actor: Actor,
    layers: PlotLayer[],
    q: PlotListQueryDto,
    limit: number,
    offset: number,
  ) {
    const byId = new Map(layers.map((layer) => [layer.layerId, layer]));
    // The page's plots are picked first; names, counts and numbers are then looked up for those rows only.
    const { rows } = await tx.execute<SurveyedRow & MadeIn>(
      this.surveyedSelect(sql`
      FROM (SELECT fs.layer_id, fs.feature_id ${this.surveyedQuery(actor, layers, q)}
             ORDER BY s.received_at DESC, fs.layer_id, fs.feature_id LIMIT ${limit} OFFSET ${offset}) pg
      JOIN survey.feature_state fs ON fs.layer_id = pg.layer_id AND fs.feature_id = pg.feature_id
      JOIN survey.submissions s ON s.submission_id = fs.last_surveyed_id
      JOIN auth.users u ON u.user_id = s.user_id`),
    );
    return rows.map((row) => this.described(row, byId.get(row.layerId)!));
  }

  /**
   * One file's plots without an approved survey of their own, with the search, as layer_id, feature_id, plot_no. A plot
   * number hidden from the caller is neither shown nor searched (the search would reveal it by trial).
   */
  private pendingOf(layer: PlotLayer, search: string | undefined): SQL {
    const no = hidesPlotNo(layer.hidden)
      ? sql`NULL::text`
      : plotNoAt('f.properties', layer.plotNoKey);
    const where: SQL[] = [sql`NOT ${SURVEYED('fs')}`];
    if (search) {
      where.push(plotNoMatch(no, search));
      // An index of the file first finds the plots that can match; the plot number test above decides. A short search:
      // the attribute holding exactly that value (f_<layer>_props; as text or a number, in any of its cases). A longer one:
      // the trigram index on the attribute text (f_<layer>_search), except with " or \, which JSON text escapes.
      if (search.length <= SHORT_SEARCH) {
        const values: Record<string, string | number>[] = [
          ...new Set([search, search.toUpperCase(), search.toLowerCase()]),
        ].map((value) => ({ [layer.plotNoKey]: value }));
        if (/^[0-9]+$/.test(search))
          values.push({ [layer.plotNoKey]: Number(search) });
        where.push(
          sql`(${sql.join(
            values.map(
              (value) => sql`f.properties @> ${JSON.stringify(value)}::jsonb`,
            ),
            sql` OR `,
          )})`,
        );
      } else if (!/["\\]/.test(search)) {
        where.push(sql`f.properties::text ILIKE ${LIKE(search)}`);
      }
    }
    // featureTable refuses anything but a checked integer id.
    return sql`SELECT ${layer.layerId}::bigint AS layer_id, f.feature_id, ${no} AS plot_no
                 FROM ${featureTable(layer.layerId, true)} f
                 LEFT JOIN survey.feature_state fs ON fs.layer_id = ${layer.layerId} AND fs.feature_id = f.feature_id
                WHERE ${sql.join(where, sql` AND `)}`;
  }

  /** How many plots of each file are not surveyed (with the search), in one count for all the files. */
  private async pendingCounts(
    tx: Tx,
    layers: PlotLayer[],
    search: string | undefined,
  ): Promise<Map<number, number>> {
    if (layers.length > MAX_LAYERS)
      throw new BadRequestException(
        'Too many files: choose a scheme or a file first',
      );
    const counts = new Map(layers.map((layer) => [layer.layerId, 0]));
    const counted = search
      ? layers.filter((layer) => !hidesPlotNo(layer.hidden))
      : layers;
    if (counted.length > 0) {
      const { rows } = await tx.execute<{ layerId: number; n: number }>(sql`
        SELECT layer_id::int AS "layerId", count(*)::int AS n
          FROM (${sql.join(
            counted.map((layer) => this.pendingOf(layer, search)),
            sql` UNION ALL `,
          )}) p GROUP BY 1`);
      for (const row of rows) counts.set(row.layerId, row.n);
    }
    return counts;
  }

  /** The not-surveyed counts, or the refusal pendingCounts gives for too many files. */
  private mustCount(counts: Map<number, number> | null): Map<number, number> {
    if (!counts)
      throw new BadRequestException(
        'Too many files: choose a scheme or a file first',
      );
    return counts;
  }

  /**
   * One page of the not-surveyed tab, newest file first and highest plot number first within a file. The counts say which files the
   * page falls in, so only those (one or two) are read and sorted, not every plot of every file.
   */
  private async pendingRows(
    tx: Tx,
    layers: PlotLayer[],
    counts: Map<number, number>,
    search: string | undefined,
    limit: number,
    offset: number,
  ) {
    const byId = new Map(layers.map((layer) => [layer.layerId, layer]));
    const pages: SQL[] = [];
    let start = 0;
    for (const layer of byLayer(layers)) {
      const from = Math.max(offset - start, 0);
      const to = Math.min(
        offset + limit - start,
        counts.get(layer.layerId) ?? 0,
      );
      if (to > from) {
        pages.push(
          sql`(SELECT * FROM (${this.pendingOf(layer, search)}) p ORDER BY ${NUMBER_ORDER('p.plot_no')}, p.feature_id DESC LIMIT ${to - from} OFFSET ${from})`,
        );
      }
      start += counts.get(layer.layerId) ?? 0;
      if (start >= offset + limit) break;
    }
    if (pages.length === 0) return [];
    const { rows } = await tx.execute<PendingRow>(
      pendingSelect(sql.join(pages, sql` UNION ALL `)),
    );
    return rows.map((row) => this.described(row, byId.get(row.layerId)!));
  }

  /** An exact count: tabs, progress and paging must agree with the rows (a count is fast here: one place's plots). */
  private async count(tx: Tx, from: SQL): Promise<number> {
    const { rows } = await tx.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n ${from}`,
    );
    return rows[0]!.n;
  }

  /**
   * A row with its file and place names (a surveyed village plot: the zone and scheme its survey was made in), and plot
   * numbers hidden where the plot number column is hidden from the caller.
   */
  private described<
    T extends {
      layerId: number;
      featureId: number;
      plotNo: string | null;
      parentNo: string | null;
    } & MadeIn,
  >(row: T, layer: PlotLayer) {
    const { surveyZone, surveyScheme, ...rest } = row;
    const hidesNo = hidesPlotNo(layer.hidden);
    return {
      ...rest,
      plotNo: hidesNo ? null : row.plotNo,
      parentNo: hidesNo ? null : row.parentNo,
      fileName: layer.fileName,
      ...namesOf(layer, { surveyZone, surveyScheme }),
    };
  }

  private plotNo(
    row: { plotNo: string | null; featureId: number },
    layer: PlotLayer,
  ): string {
    return (!hidesPlotNo(layer.hidden) && row.plotNo) || `#${row.featureId}`;
  }

  /** The questions of the published scheme or village form that hold answers (no photos, notes or fields hidden on the form). */
  private async formFields(tx: Tx, type: FormType): Promise<FormField[]> {
    return (await publishedFields(tx, type)).filter(
      (field) =>
        field.type !== 'PHOTO' &&
        field.type !== 'NOTE' &&
        field.access !== 'HIDDEN',
    );
  }
}

/** A form answer as people read it: choices by their label, several choices joined; empty when the column is hidden. */
function answer(
  field: FormField,
  values: Record<string, unknown>,
  hidden: string[],
): unknown {
  const property = propertyOf(field);
  if (hidden.includes(property)) return '';
  const value = values[property];
  const label = (one: unknown) =>
    field.options?.find((option) => option.value === String(one))?.label ?? one;
  if (Array.isArray(value)) return value.map(label).join('; ');
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return field.options ? label(value) : value;
}

/** Refuses an export holding more rows of a file than a policy lets leave at once (max_rows), as the map's export does. */
function perFileCap(
  counts: Map<number, number>,
  layers: Map<number, PlotLayer>,
): void {
  for (const [layerId, count] of counts) {
    const layer = layers.get(layerId)!;
    if (layer.maxRows !== null && count > layer.maxRows) {
      throw new BadRequestException(
        `${layer.fileName}: at most ${layer.maxRows.toLocaleString('en-IN')} plots of this file may be exported at once. Narrow the filters`,
      );
    }
  }
}

const sum = (counts: Map<number, number>): number =>
  [...counts.values()].reduce((total, n) => total + n, 0);

/** Files in the order the not-surveyed tab lists them. */
const byLayer = (layers: PlotLayer[]): PlotLayer[] =>
  [...layers].sort((a, b) => b.layerId - a.layerId);

/** Not-surveyed rows with their survey state and parent plot's number, in tab order. */
const pendingSelect = (plots: SQL): SQL => sql`
  SELECT pg.layer_id::int AS "layerId", pg.feature_id::float8 AS "featureId", pg.plot_no AS "plotNo", fs.status AS "plotStatus",
         fs.parent_feature_id IS NOT NULL AS "subPlot",
         (SELECT ${plotNoOf('pf.current_values')} FROM survey.feature_state pf
           WHERE pf.layer_id = fs.layer_id AND pf.feature_id = fs.parent_feature_id) AS "parentNo"
    FROM (${plots}) pg
    LEFT JOIN survey.feature_state fs ON fs.layer_id = pg.layer_id AND fs.feature_id = pg.feature_id
   ORDER BY pg.layer_id DESC, ${NUMBER_ORDER('pg.plot_no')}, pg.feature_id DESC`;

function plotNoIn(values: Record<string, unknown>): string | null {
  const key = Object.keys(values).find((name) =>
    PLOT_NO_KEYS.includes(name.toLowerCase()),
  );
  const value = key === undefined ? null : values[key];
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : null;
}

function pendingLabel(row: {
  plotStatus: string | null;
  subPlot: boolean;
  parentNo: string | null;
}): string {
  const waiting = {
    SUBMITTED: 'Survey waiting for review',
    RETURNED: 'Returned to the surveyor',
    REJECTED: 'Survey rejected',
  }[row.plotStatus ?? ''];
  if (waiting) return waiting;
  return row.subPlot
    ? `Sub-plot of ${row.parentNo ?? 'another plot'}, not surveyed`
    : 'Not surveyed';
}
