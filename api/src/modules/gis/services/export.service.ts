import { randomBytes, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type SQL, sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import Cursor from 'pg-cursor';
import writeXlsxFile from 'write-excel-file/node';
import type { Actor } from '../../auth/services/admin-transaction.service.js';
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import type { Env } from '../../../config/env.js';
import { APP_PG_POOL } from '../../../db/db.module.js';
import { REDIS } from '../../../redis/redis.module.js';
import { GdalService } from './gdal.service.js';
import { GisAccess } from './gis-access.service.js';
import {
  type FeatureQuery,
  LayersService,
  featureTable,
} from './layers.service.js';
import { StorageService } from './storage.service.js';
import type { RuleCondition } from '../utils/style.js';

export const EXPORT_FORMATS = [
  'geojson',
  'kml',
  'kmz',
  'gpkg',
  'dxf',
  'shp',
  'csv',
  'xlsx',
] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

const FORMAT: Record<
  ExportFormat,
  { extension: string; type: string; driver?: string[] }
> = {
  geojson: { extension: 'geojson', type: 'application/geo+json' },
  csv: { extension: 'csv', type: 'text/csv; charset=utf-8' },
  kml: {
    extension: 'kml',
    type: 'application/vnd.google-earth.kml+xml',
    driver: ['-f', 'LIBKML'],
  },
  // A KMZ is a zip with the whole KML as doc.kml (see `target` below). Letting LIBKML write the .kmz itself would put only
  // a link in doc.kml and the features in layers/*.kml, which some viewers do not follow.
  kmz: {
    extension: 'kmz',
    type: 'application/vnd.google-earth.kmz',
    driver: ['-f', 'LIBKML'],
  },
  gpkg: {
    extension: 'gpkg',
    type: 'application/geopackage+sqlite3',
    driver: ['-f', 'GPKG'],
  },
  // DXF has no attribute fields: the drawing carries the shapes only.
  dxf: {
    extension: 'dxf',
    type: 'application/dxf',
    driver: ['-f', 'DXF', '-select', ''],
  },
  // .shz is a zipped Shapefile (.shp, .shx, .dbf, .prj, .cpg in one archive); it is handed out as .zip
  shp: {
    extension: 'zip',
    type: 'application/zip',
    driver: ['-f', 'ESRI Shapefile', '-lco', 'ENCODING=UTF-8'],
  },
  xlsx: {
    extension: 'xlsx',
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  },
};

const MAX_ROWS = 2_000_000;
const MAX_EXCEL_ROWS = 200_000;
/** An Excel file is built in memory: rows times columns bounds what that takes. */
const MAX_EXCEL_CELLS = 2_000_000;
/** Each running export reads through a database connection of its own until it ends: at most this many at once. */
const MAX_RUNNING_EXPORTS = 4;
export const EXPORT_RETRY_SECONDS = 10;
const BATCH = 4000;
const TICKET_SECONDS = 60;

/** What a download link stands for. It is kept in Redis for a minute and can be used once. */
type Ticket =
  | {
      kind: 'export';
      layerId: number;
      surveyed?: boolean;
      format: ExportFormat;
      fileName: string;
      columns: string[];
      hidden: string[];
      cap: number;
      search?: string | undefined;
      filters: RuleCondition[];
    }
  | { kind: 'original'; key: string; fileName: string; size: number };

export interface Download {
  stream: Readable;
  fileName: string;
  contentType: string;
  size?: number;
}

const csvCell = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  const text = String(value);
  // A cell that a spreadsheet would run as a formula is written as text (CSV injection).
  const safe =
    /^[=+\-@\t\r]/.test(text) && typeof value !== 'number' ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

/**
 * The file name of an export, without extension: letters, digits and . _ - only. It is also the layer name GDAL writes
 * (-nln), so it never starts with "-" (GDAL would take it for an option) or "." (a hidden file).
 */
export const exportBaseName = (name: string): string =>
  name
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 80) || 'layer';

/** The cells of an Excel export (feature id, longitude and latitude are columns too), or why it is refused. */
export function excelProblem(rows: number, columns: number): string | null {
  if (rows > MAX_EXCEL_ROWS) {
    return `Excel export is limited to ${MAX_EXCEL_ROWS.toLocaleString('en-IN')} rows. Filter the table or export CSV`;
  }
  if (rows * (columns + 3) > MAX_EXCEL_CELLS) {
    return `Excel export is limited to ${MAX_EXCEL_CELLS.toLocaleString('en-IN')} cells (rows × columns). Filter the table or export CSV`;
  }
  return null;
}

/**
 * Exports and downloads.
 *
 * A download happens in two steps. The page asks for a link (with its access token): the API decides whether the caller
 * may export (RBAC + ABAC on the live row), writes the audit event, and answers with a one-time link that is good for
 * a minute. The browser then simply opens the link. That lets the browser's own download start at once and save
 * straight to disk, instead of the page first holding the whole file in memory.
 *
 * CSV and GeoJSON are written to the response while the database is still reading the rows, so the first bytes leave
 * within milliseconds whatever the size. Shapefile and KML need GDAL and a finished file; Excel is built in memory.
 */
@Injectable()
export class ExportService {
  private readonly tmp: string;
  private readonly dialect = new PgDialect();
  private running = 0;

  constructor(
    @Inject(APP_PG_POOL) private readonly pool: Pool,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly access: GisAccess,
    private readonly layers: LayersService,
    private readonly gdal: GdalService,
    private readonly storage: StorageService,
    config: ConfigService<Env, true>,
  ) {
    this.tmp = config.get('UPLOAD_TMP_DIR', { infer: true });
  }

  /** Step one for an export of a layer: the decision, the audit event, and the link. */
  async exportLink(
    actor: Actor,
    client: ClientInfo,
    layerId: number,
    format: ExportFormat,
    query: Pick<FeatureQuery, 'filters' | 'search'>,
  ): Promise<{ url: string; fileName: string; rows: number }> {
    const view = await this.layers.view(actor, client, layerId);
    const where = this.layers.where(view, query);
    const fileName = `${exportBaseName(view.name)}.${FORMAT[format].extension}`;

    // The decision for EXPORT is taken now, on the live row, and the event commits with it. The rows are counted only
    // for a caller who may export.
    const { cap, total } = await this.access.forDataset(
      actor,
      client,
      view.datasetId,
      'gis_file.EXPORT',
      async (tx, dataset, decision) => {
        const policyCap = Number(decision.obligations['max_rows']);
        const limit = Math.min(
          MAX_ROWS,
          Number.isInteger(policyCap) && policyCap > 0 ? policyCap : MAX_ROWS,
          view.maxRows ?? MAX_ROWS,
        );
        const counted = await tx.execute<{ n: number }>(
          sql`SELECT count(*)::float8 AS n FROM ${featureTable(view.id, view.surveyed)} f WHERE ${where}`,
        );
        const total = counted.rows[0]!.n;
        const excel =
          format === 'xlsx'
            ? excelProblem(Math.min(total, limit), view.attributes.length)
            : null;
        if (excel) {
          throw new BadRequestException(excel);
        }
        await this.access.event(
          client,
          actor,
          'EXPORT',
          'GIS_DATA_EXPORTED',
          'SUCCESS',
          {
            datasetId: view.datasetId,
            dataset: dataset.name,
            layerId,
            layer: view.name,
            format,
            rows: Math.min(total, limit),
            filtered: query.filters.length > 0 || !!query.search,
            filters: query.filters,
            search: query.search ?? null,
          },
          tx,
        );
        return { cap: limit, total };
      },
    );
    const url = await this.issue({
      kind: 'export',
      layerId,
      surveyed: view.surveyed,
      format,
      fileName,
      columns: view.attributes.map((attribute) => attribute.name),
      hidden: view.hidden,
      cap,
      search: query.search,
      filters: query.filters,
    });
    return { url, fileName, rows: Math.min(total, cap) };
  }

  /** Step one for the file exactly as it was uploaded. */
  async originalLink(
    actor: Actor,
    client: ClientInfo,
    datasetId: number,
  ): Promise<{ url: string; fileName: string }> {
    const file = await this.access.forDataset(
      actor,
      client,
      datasetId,
      'gis_file.EXPORT',
      async (tx, dataset) => {
        const { rows } = await tx.execute<{
          key: string;
          fileName: string;
          size: number;
        }>(sql`
        SELECT storage_key AS key, original_filename AS "fileName", file_size::float8 AS size
          FROM gis.imports WHERE dataset_id = ${datasetId} AND status = 'DONE' ORDER BY version DESC LIMIT 1`);
        if (!rows[0]) {
          throw new NotFoundException(
            'This file has no processed upload to download',
          );
        }
        await this.access.event(
          client,
          actor,
          'EXPORT',
          'GIS_ORIGINAL_DOWNLOADED',
          'SUCCESS',
          {
            datasetId,
            name: dataset.name,
            fileName: rows[0].fileName,
            bytes: rows[0].size,
          },
          tx,
        );
        return rows[0];
      },
    );
    return {
      url: await this.issue({ kind: 'original', ...file }),
      fileName: file.fileName,
    };
  }

  /**
   * Step two: the link is exchanged, once, for the file. An unknown, used or expired link is simply not found. While
   * MAX_RUNNING_EXPORTS exports are running here, an export link is refused (429) without being used up, so the browser
   * can try it again a moment later.
   */
  async redeem(ticketId: string): Promise<Download> {
    const key = `download:${ticketId}`;
    const valid = /^[A-Za-z0-9_-]{43}$/.test(ticketId);
    const peeked = valid ? await this.redis.get(key) : null;
    if (
      peeked &&
      (JSON.parse(peeked) as Ticket).kind === 'export' &&
      this.running >= MAX_RUNNING_EXPORTS
    ) {
      throw new HttpException(
        'Too many downloads running, try again shortly',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const stored = peeked ? await this.redis.getdel(key) : null;
    if (!stored) {
      throw new NotFoundException(
        'This download link has expired. Start the download again',
      );
    }
    const ticket = JSON.parse(stored) as Ticket;
    if (ticket.kind === 'original') {
      return {
        stream: await this.storage.get(ticket.key),
        fileName: ticket.fileName,
        contentType: 'application/octet-stream',
        size: ticket.size,
      };
    }
    // The slot is held while the rows are read from the database, and given back once (end, error or cancel).
    this.running += 1;
    let held = true;
    const release = () => {
      if (held) {
        held = false;
        this.running -= 1;
      }
    };
    const { type, driver } = FORMAT[ticket.format];
    if (ticket.format === 'csv' || ticket.format === 'geojson') {
      const stream = Readable.from(
        ticket.format === 'csv' ? this.csv(ticket) : this.geojson(ticket, true),
      );
      stream.once('close', release);
      return { stream, fileName: ticket.fileName, contentType: type };
    }

    // Formats that need a finished file: written in a private directory that goes when the download ends.
    const dir = join(this.tmp, `export-${randomUUID()}`);
    try {
      await mkdir(dir, { recursive: true, mode: 0o755 });
      let file: string;
      if (ticket.format === 'xlsx') {
        file = join(dir, 'out.xlsx');
        await this.excel(ticket, file);
      } else {
        await pipeline(
          Readable.from(this.geojson(ticket, false)),
          createWriteStream(join(dir, 'in.geojsonl'), { mode: 0o644 }),
        );
        release();
        const out =
          ticket.format === 'shp'
            ? 'out.shz'
            : `out.${FORMAT[ticket.format].extension}`;
        const work = this.gdal.workPath(dir);
        const target =
          ticket.format === 'kmz'
            ? `/vsizip/${work}/${out}/doc.kml`
            : `${work}/${out}`;
        await this.gdal.convert([
          '-if',
          'GeoJSONSeq',
          ...driver!,
          '-nln',
          ticket.fileName.replace(/\.[^.]+$/, ''),
          target,
          `${work}/in.geojsonl`,
        ]);
        file = join(dir, out);
      }
      release();
      const { size } = await stat(file);
      const stream = createReadStream(file);
      stream.once(
        'close',
        () => void rm(dir, { recursive: true, force: true }),
      );
      return { stream, fileName: ticket.fileName, contentType: type, size };
    } catch (error) {
      release();
      await rm(dir, { recursive: true, force: true });
      throw error;
    }
  }

  private async issue(ticket: Ticket): Promise<string> {
    const id = randomBytes(32).toString('base64url');
    await this.redis.set(
      `download:${id}`,
      JSON.stringify(ticket),
      'EX',
      TICKET_SECONDS,
    );
    return `/api/v1/gis/downloads/${id}`;
  }

  /**
   * The rows of an export, read through a database cursor in batches: nothing is held in memory but the batch in hand,
   * and the reader can stop at any point (the browser cancelled the download) without the query running on.
   */
  private async *rows<T>(
    ticket: Extract<Ticket, { kind: 'export' }>,
    select: SQL,
  ): AsyncGenerator<T[]> {
    // The filters were checked against the layer when the link was made; the same builder turns them into SQL again,
    // over the attributes the caller could see then.
    const attributes = (await this.layers.attributesOf(ticket.layerId)).filter(
      (attribute) => ticket.columns.includes(attribute.name),
    );
    const where = this.layers.where(
      { id: ticket.layerId, hidden: ticket.hidden, attributes },
      ticket,
    );
    const { sql: text, params } = this.dialect.sqlToQuery(
      sql`SELECT ${select} FROM ${featureTable(ticket.layerId, ticket.surveyed)} f WHERE ${where} ORDER BY f.feature_id LIMIT ${ticket.cap}`,
    );
    const client = await this.pool.connect();
    const cursor = client.query(new Cursor<T>(text, params));
    try {
      for (;;) {
        const batch = await cursor.read(BATCH);
        if (batch.length === 0) return;
        yield batch;
      }
    } finally {
      await cursor.close().catch(() => undefined);
      client.release();
    }
  }

  private async *csv(
    ticket: Extract<Ticket, { kind: 'export' }>,
  ): AsyncGenerator<string> {
    // A byte-order mark, so that Excel reads the file as UTF-8 (Hindi names would otherwise turn to noise).
    yield `﻿${['WKT', 'FEATURE_ID', ...ticket.columns].map(csvCell).join(',')}\r\n`;
    const select = sql`ST_AsText(f.geom, 7) AS wkt, f.feature_id::float8 AS id, f.properties AS properties`;
    for await (const batch of this.rows<{
      wkt: string;
      id: number;
      properties: Record<string, unknown>;
    }>(ticket, select)) {
      let chunk = '';
      for (const row of batch) {
        chunk += `${csvCell(row.wkt)},${row.id}`;
        for (const column of ticket.columns)
          chunk += `,${csvCell(row.properties[column])}`;
        chunk += '\r\n';
      }
      yield chunk;
    }
  }

  /** `collection` = one GeoJSON FeatureCollection; otherwise one feature per line (what GDAL converts from). The database writes each feature as text. */
  private async *geojson(
    ticket: Extract<Ticket, { kind: 'export' }>,
    collection: boolean,
  ): AsyncGenerator<string> {
    const select = sql`json_build_object('type', 'Feature', 'id', f.feature_id, 'properties', f.properties ${this.layers.without(ticket.hidden)},
                                         'geometry', ST_AsGeoJSON(f.geom, 7)::json)::text AS feature`;
    let first = true;
    if (collection) yield '{"type":"FeatureCollection","features":[\n';
    for await (const batch of this.rows<{ feature: string }>(ticket, select)) {
      const lines = batch.map((row) => row.feature);
      yield collection
        ? (first ? '' : ',\n') + lines.join(',\n')
        : `${lines.join('\n')}\n`;
      first = false;
    }
    if (collection) yield '\n]}\n';
  }

  /** The attribute table as a workbook: one row per feature, plus the longitude and latitude of a point on it. */
  private async excel(
    ticket: Extract<Ticket, { kind: 'export' }>,
    path: string,
  ): Promise<void> {
    const header = [
      'Feature ID',
      ...ticket.columns,
      'Longitude',
      'Latitude',
    ].map((value) => ({ value, fontWeight: 'bold' as const }));
    const data: unknown[][] = [header];
    const select = sql`f.feature_id::float8 AS id, f.properties AS properties, ST_X(ST_PointOnSurface(f.geom)) AS lon, ST_Y(ST_PointOnSurface(f.geom)) AS lat`;
    for await (const batch of this.rows<{
      id: number;
      properties: Record<string, unknown>;
      lon: number;
      lat: number;
    }>(ticket, select)) {
      for (const row of batch) {
        data.push([
          row.id,
          ...ticket.columns.map((name) => {
            const value = row.properties[name];
            return typeof value === 'number' || typeof value === 'boolean'
              ? value
              : value === undefined || value === null
                ? null
                : String(value).slice(0, 32000);
          }),
          row.lon,
          row.lat,
        ]);
      }
    }
    await writeXlsxFile(data as never, { stickyRowsCount: 1 } as never).toFile(
      path,
    );
  }
}
