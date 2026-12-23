import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../auth/services/admin-transaction.service.js';
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import { GisAccess } from '../../gis/services/gis-access.service.js';
import { featureTable } from '../../gis/services/layers.service.js';
import {
  type CutDto,
  MAX_PARTS,
  type NewPlotCheckDto,
  type NewPlotPlaceDto,
  type SnapQueryDto,
} from '../dto/survey.dto.js';
import { propertyOf } from '../form-rules.js';
import type { Tx } from '../../auth/services/auth-audit.service.js';
import {
  type NewPlotTarget,
  checkNewPlot,
  currentPlots,
  newPlotProblem,
} from '../new-plot-rules.js';
import { checkShape, geoJson, parseShape } from '../submit-checks.js';
import {
  SCHEME_OF,
  formTypeOf,
  plotNoOf,
  publishedFields,
  requireWebSession,
  surveyPlace,
  usedPlotNumbers,
} from '../survey-place.js';
import {
  answerFields,
  fileAttributes,
  fileView,
  hidesPlotNo,
  layerMasks,
  partFields,
  schemePlotsMasks,
} from '../visible-layers.js';

/**
 * How far each end of a cut line is stretched before cutting (Web Mercator metres, about 1.8 m on the ground here), so a
 * line started or ended on the plot's border, or just inside it, still crosses the border.
 */
const EDGE_REACH = 2;
/** Snapping reads plots only in a view this small (degrees, about 5.5 km), and at most this many of them. */
const SNAP_SPAN = 0.05;
const SNAP_MAX = 4000;

/** What the web map's plot tools read before a change is saved (the change itself: SubmissionsService.changeOnMap). */
@Injectable()
export class MapChangesService {
  constructor(private readonly access: GisAccess) {}

  /**
   * Where the caller may change plots on the map (survey_plot.UPDATE): the layers (and those of them whose plot number is
   * hidden from the caller), and the places of files whose scheme takes a new plot drawn outside every file.
   */
  rights(actor: Actor, client: ClientInfo) {
    return this.access.tx(actor, client, async (tx) => {
      const { rows: web } = await tx.execute<{ channel: string }>(
        sql`SELECT channel FROM survey.session_info()`,
      );
      if (web[0]?.channel !== 'WEB')
        return { layers: [], numbersHidden: [], outside: [] };
      const { rows } = await tx.execute<{
        layers: number[];
        outside: { nodeCd: number; schemeCd: number }[];
      }>(sql`
        WITH node AS (SELECT DISTINCT scheme_cd AS cd, ${SCHEME_OF('scheme_cd')} AS scheme FROM gis.datasets WHERE status <> 'DELETED'),
             ok AS MATERIALIZED (
               SELECT cd, scheme,
                      (master.authorize('survey_plot.UPDATE', cd, '{}'::jsonb, ${this.access.env(client)}::jsonb)).allowed AS here,
                      (master.authorize('survey_plot.UPDATE', scheme, '{}'::jsonb, ${this.access.env(client)}::jsonb)).allowed AS scheme_ok
                 FROM node)
        SELECT COALESCE((SELECT json_agg(l.layer_id::int ORDER BY l.layer_id) FROM gis.layers l
                           JOIN gis.datasets d ON d.dataset_id = l.dataset_id JOIN ok ON ok.cd = d.scheme_cd
                          WHERE l.is_live AND d.status <> 'DELETED' AND ok.here), '[]') AS layers,
               COALESCE((SELECT json_agg(json_build_object('nodeCd', cd, 'schemeCd', scheme)) FROM ok WHERE scheme_ok), '[]') AS outside`);
      // Only files the caller may also see on the map (a policy can hide one file of a place). Where the plot number is
      // hidden from them, a number cannot be typed: no divide, join or new plot there (numbersHidden), only a boundary.
      const masks = await layerMasks(tx, this.access, client, rows[0]!.layers);
      const layers = rows[0]!.layers.filter((layerId) => masks.get(layerId));
      const numbersHidden = layers.filter((layerId) =>
        hidesPlotNo(masks.get(layerId)!),
      );
      // A new plot outside every file goes to the scheme's "Surveyor-added plots" file: offered only where that file may be
      // seen and its plot number typed.
      const schemes = await schemePlotsMasks(
        tx,
        this.access,
        client,
        [...new Set(rows[0]!.outside.map((place) => place.schemeCd))],
        actor.userId,
      );
      const outside = rows[0]!.outside.filter((place) => {
        const hidden = schemes.get(place.schemeCd);
        return hidden && !hidesPlotNo(hidden);
      });
      return { layers, numbersHidden, outside };
    });
  }

  /**
   * A plot as it stands (approved shape over the imported one), with the version a change of it must name, and the form
   * questions a part of a divide answers with the plot's answers to start from.
   */
  plot(actor: Actor, client: ClientInfo, layerId: number, featureId: number) {
    return this.access.tx(actor, client, async (tx) => {
      await requireWebSession(tx);
      const place = await surveyPlace(
        tx,
        this.access,
        client,
        actor,
        { layerId },
        'survey_plot.UPDATE',
      );
      const hidden = await fileView(tx, this.access, client, layerId);
      const { rows } = await tx.execute<{
        geometry: unknown;
        version: number;
        plotNo: string | null;
        areaSqM: number | null;
        vals: Record<string, unknown>;
      }>(sql`
        SELECT ST_AsGeoJSON(g.geom, 9)::jsonb AS geometry, g.version, ${plotNoOf('g.vals')} AS "plotNo",
               CASE WHEN ST_Dimension(g.geom) = 2 THEN ST_Area(g.geom::geography) END AS "areaSqM", g.vals
          FROM (${standing(layerId, featureId)}) g`);
      const plot = rows[0];
      if (!plot) throw new NotFoundException('Plot not found');
      const fields = (
        await partFields(
          tx,
          await publishedFields(tx, formTypeOf(place.schemeCd)),
          layerId,
          hidden,
        )
      ).filter((field) => field.access !== 'HIDDEN');
      const { vals, ...shape } = plot;
      if (hidesPlotNo(hidden)) shape.plotNo = null;
      return {
        ...shape,
        fields,
        values: Object.fromEntries(
          fields.map((field) => [field.key, vals[propertyOf(field)] ?? null]),
        ),
      };
    });
  }

  /** The form questions a new plot in this file (or outside every file) answers, as a divide's part does. */
  newPlotFields(actor: Actor, client: ClientInfo, dto: NewPlotPlaceDto) {
    return this.access.tx(actor, client, async (tx) => {
      const place = await this.newPlotPlace(tx, client, actor, dto);
      const form = await publishedFields(tx, formTypeOf(place.target.placeCd));
      return {
        fields: answerFields(form, place.attributes, place.hidden).filter(
          (field) => field.access !== 'HIDDEN',
        ),
      };
    });
  }

  /**
   * A drawn new plot measured against the new-plot rules (nothing is saved): its area and perimeter, the plots it would
   * cover (with the covered part), the part outside its file, and whether its typed number is already used in the file.
   */
  checkNewPlot(actor: Actor, client: ClientInfo, dto: NewPlotCheckDto) {
    return this.access.tx(actor, client, async (tx) => {
      const place = await this.newPlotPlace(tx, client, actor, dto);
      await parseShape(tx, dto.geometry);
      const check = await checkNewPlot(tx, place.target, geoJson(dto.geometry));
      const plotNoUsed =
        !!dto.plotNo &&
        place.target.layerId !== null &&
        (await usedPlotNumbers(tx, place.target.layerId, [], [dto.plotNo]))
          .length > 0;
      return { ...check, plotNoUsed, problem: newPlotProblem(check) };
    });
  }

  /**
   * The plots of these layers (as they stand) inside the view, for snapping a new plot's corners to their corners and
   * edges: only polygon files on the map the caller may see, in a view of at most SNAP_SPAN degrees, at most SNAP_MAX.
   */
  snap(actor: Actor, client: ClientInfo, dto: SnapQueryDto) {
    const [west, south, east, north] = dto.bbox as [
      number,
      number,
      number,
      number,
    ];
    if (!(
      west < east &&
      south < north &&
      Math.abs(south) <= 85 &&
      Math.abs(north) <= 85
    ))
      throw new BadRequestException('bbox is west,south,east,north');
    if (east - west > SNAP_SPAN || north - south > SNAP_SPAN)
      throw new BadRequestException('Zoom in to snap to plots');
    return this.access.tx(actor, client, async (tx) => {
      await requireWebSession(tx);
      const { rows: live } = await tx.execute<{ id: number }>(sql`
        SELECT l.layer_id::int AS id FROM gis.layers l JOIN gis.datasets d ON d.dataset_id = l.dataset_id
         WHERE l.layer_id = ANY(${`{${dto.layers.join(',')}}`}::bigint[]) AND l.is_live AND d.status <> 'DELETED'
           AND l.geometry_type = 'POLYGON' ORDER BY 1`);
      const masks = await layerMasks(
        tx,
        this.access,
        client,
        live.map((layer) => layer.id),
      );
      const layers = live
        .map((layer) => layer.id)
        .filter((id) => masks.get(id));
      if (layers.length === 0) return { plots: [], more: false };
      const box = sql`ST_Transform(ST_MakeEnvelope(${west}, ${south}, ${east}, ${north}, 4326), 3857)`;
      const { rows } = await tx.execute<{
        layerId: number;
        featureId: number;
        geometry: unknown;
      }>(sql`
        SELECT layer_id AS "layerId", feature_id::float8 AS "featureId", ST_AsGeoJSON(geom, 9)::jsonb AS geometry
          FROM (${sql.join(
            layers.map((layerId) => currentPlots(layerId, box)),
            sql` UNION ALL `,
          )}) p
         WHERE ST_Dimension(geom) = 2
         LIMIT ${SNAP_MAX + 1}`);
      return { plots: rows.slice(0, SNAP_MAX), more: rows.length > SNAP_MAX };
    });
  }

  /**
   * Where a new plot goes, without making anything: a file's layer (survey_plot.UPDATE there, the file seen on the map), or
   * outside every file the scheme's "Surveyor-added plots" (its layer if it has one yet). With the columns hidden from the
   * caller there and the file's attribute names.
   */
  private async newPlotPlace(
    tx: Tx,
    client: ClientInfo,
    actor: Actor,
    dto: NewPlotPlaceDto,
  ) {
    await requireWebSession(tx);
    if (dto.layerId !== undefined) {
      const place = await surveyPlace(
        tx,
        this.access,
        client,
        actor,
        { layerId: dto.layerId },
        'survey_plot.UPDATE',
      );
      const hidden = await fileView(tx, this.access, client, dto.layerId);
      if (hidesPlotNo(hidden))
        throw new ForbiddenException(
          'Plot numbers are hidden from you in this file',
        );
      const target: NewPlotTarget = {
        layerId: dto.layerId,
        surveyMade: place.surveyMade,
        placeCd: place.schemeCd,
      };
      return {
        target,
        hidden,
        attributes: await fileAttributes(tx, dto.layerId),
      };
    }
    if (dto.schemeCd === undefined)
      throw new BadRequestException(
        "Name the plot's file (layerId), or for a new plot outside every file its scheme (schemeCd)",
      );
    const { rows } = await tx.execute<{
      known: boolean;
      placeCd: number;
      layerId: number | null;
    }>(sql`
      SELECT EXISTS (SELECT 1 FROM gis.places WHERE place_cd = p.cd) AS known, ${SCHEME_OF('p.cd')} AS "placeCd",
             (SELECT l.layer_id::int FROM gis.datasets d JOIN gis.layers l ON l.dataset_id = d.dataset_id
               WHERE d.scheme_cd = p.cd AND d.source_format = 'SURVEY' AND d.status <> 'DELETED' ORDER BY l.layer_id LIMIT 1) AS "layerId"
        FROM (SELECT ${dto.schemeCd}::int AS cd) p`);
    const found = rows[0]!;
    if (!found.known)
      throw new BadRequestException('schemeCd is not a scheme or a village');
    const decision = await this.access.decideAt(
      tx,
      client,
      'survey_plot.UPDATE',
      dto.schemeCd,
    );
    if (!decision.allowed)
      throw new ForbiddenException(
        await this.access.refusalMessage(tx, decision),
      );
    const hidden = (
      await schemePlotsMasks(
        tx,
        this.access,
        client,
        [dto.schemeCd],
        actor.userId,
      )
    ).get(dto.schemeCd);
    if (!hidden)
      throw new NotFoundException(
        'The surveyor-added plots of this scheme are not shown to you',
      );
    if (hidesPlotNo(hidden))
      throw new ForbiddenException(
        'Plot numbers are hidden from you in this file',
      );
    const target: NewPlotTarget = {
      layerId: found.layerId,
      surveyMade: true,
      placeCd: found.placeCd,
    };
    return { target, hidden, attributes: null };
  }

  /** The parts the plot would be divided into by these lines (nothing is saved): 2 to MAX_PARTS, each with its area. */
  cut(actor: Actor, client: ClientInfo, dto: CutDto) {
    for (const line of dto.lines) {
      checkShape(line.geometry);
      if (line.geometry['type'] !== 'LineString')
        throw new BadRequestException('A cut is a line');
    }
    return this.access.tx(actor, client, async (tx) => {
      await requireWebSession(tx);
      await surveyPlace(
        tx,
        this.access,
        client,
        actor,
        { layerId: dto.layerId },
        'survey_plot.UPDATE',
      );
      await fileView(tx, this.access, client, dto.layerId);
      const lines = JSON.stringify(dto.lines.map((line) => line.geometry));
      const { rows: plots } = await tx.execute<{
        valid: boolean;
        pieces: number;
      }>(sql`
        SELECT ST_IsValid(geom) AS valid, ST_NumGeometries(geom)::int AS pieces
          FROM (${standing(dto.layerId, dto.featureId)}) g WHERE ST_Dimension(geom) = 2`);
      const plot = plots[0];
      if (!plot)
        throw new NotFoundException('Plot not found, or it has no area');
      // A stored shape that crosses itself cannot be cut (PostGIS would fail): say so instead of a server error.
      if (!plot.valid)
        throw new BadRequestException(
          "This plot's shape crosses itself, so it cannot be split. Correct its boundary first",
        );
      const { rows } = await tx.execute<{
        geometry: unknown;
        areaSqM: number;
      }>(sql`
        WITH plot AS (SELECT geom FROM (${standing(dto.layerId, dto.featureId)}) g),
             blade AS (SELECT ST_Union(ST_Transform(ST_LineExtend(ST_Transform(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON(v), 4326)), 3857),
                                                                  ${EDGE_REACH}, ${EDGE_REACH}), 4326)) AS g
                         FROM jsonb_array_elements(${lines}::jsonb) v),
             part AS (SELECT (ST_Dump(ST_Split(plot.geom, blade.g))).geom AS g FROM plot, blade)
        SELECT ST_AsGeoJSON(g, 9)::jsonb AS geometry, ST_Area(g::geography) AS "areaSqM"
          FROM part ORDER BY ST_Area(g::geography) DESC`);
      // A plot in several pieces comes back in as many pieces when the line misses it: only more pieces mean a cut.
      if (rows.length <= plot.pieces)
        throw new BadRequestException(
          'The line does not cut the plot. Start and end it on the border of the plot',
        );
      if (rows.length > MAX_PARTS)
        throw new BadRequestException(
          `At most ${MAX_PARTS} parts in one split`,
        );
      return { parts: rows };
    });
  }
}

/** The plot as it stands, if it is still on the map: shape, values and version. */
const standing = (layerId: number, featureId: number) => sql`
  SELECT COALESCE(s.current_geometry, f.geom) AS geom, COALESCE(s.current_values, f.properties, '{}'::jsonb) AS vals,
         COALESCE(s.version, 0) AS version
    FROM (SELECT 1) one
    LEFT JOIN ${featureTable(layerId)} f ON f.feature_id = ${featureId}
    LEFT JOIN survey.feature_state s ON s.layer_id = ${layerId} AND s.feature_id = ${featureId}
   WHERE COALESCE(s.current_geometry, f.geom) IS NOT NULL AND s.gone_submission_id IS NULL`;
