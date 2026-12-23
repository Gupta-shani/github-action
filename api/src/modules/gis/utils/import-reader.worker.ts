import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import pg from 'pg';
import { from as copyFrom } from 'pg-copy-streams';
import type { DbLogin } from '../../../config/env.js';
import type { GdalCommand } from '../services/gdal.service.js';
import {
  AttributeCollector,
  type CollectedAttributes,
  type Scalar,
} from './import-attributes.js';

/**
 * One reader of an import, on its own thread: runs the converter on a source layer (or a range of it), and for every
 * feature that comes out cleans the attributes, notes what the styling screen will want to know about them, works out
 * where and how large the feature is, and streams the row into the staging table over its own database connection.
 * Several of these run side by side for a large file; parsing half a million features on one thread was the slowest
 * part of an import.
 */
export interface ReaderJob {
  db: DbLogin;
  table: string;
  sourceNo: number;
  /** Feature ids of this reader start here, so that ids of different readers never meet. */
  firstId: number;
  command: GdalCommand;
}

export type ReaderMessage =
  | { type: 'progress'; read: number }
  | { type: 'done'; read: number; attributes: [number, CollectedAttributes][] }
  | { type: 'error'; message: string };

const FAMILY_OF: Record<string, number> = {
  Point: 1,
  MultiPoint: 1,
  LineString: 2,
  MultiLineString: 2,
  Polygon: 3,
  MultiPolygon: 3,
};
/** Starts the message of a reader that refused the file for what it holds: the rest is said to the person who uploaded it. */
export const FILE_PROBLEM = 'File problem: ';
/** A longer attribute name refuses the file (it is not a GIS attribute name). */
const MAX_ATTRIBUTE_NAME = 255;
/** The family of a feature without a shape: kept as a row without geometry in its source's layer. */
const NO_SHAPE = 0;
const RADIUS = 6378137;
const MAX_LATITUDE = 85.051129;

const csv = (value: string): string => `"${value.replaceAll('"', '""')}"`;

/**
 * Why the converter's end means the import is incomplete, or null when it finished. Anything but 0 (a feature it could
 * not convert, a timeout: 124, a crash, a kill) leaves part of the file unread, so the import fails rather than publish
 * what was read so far.
 */
export function exitProblem(
  code: number | null,
  signal: string | null,
  stderr: string,
): string | null {
  if (code === 0) return null;
  // The converter's own refusal of a feature (exit 1, a GDAL "ERROR" line): a problem of the file, said with GDAL's words.
  const refusal =
    code === 1
      ? stderr
          .split('\n')
          .filter((line) => line.startsWith('ERROR'))
          .pop()
      : undefined;
  if (refusal)
    return `${FILE_PROBLEM}A feature could not be read: ${refusal.replace(/^ERROR \d+: /, '').slice(0, 300)}`;
  const how = signal
    ? `was stopped by ${signal}`
    : code === 124
      ? 'took too long'
      : `exited with ${code}`;
  return `The converter ${how}: ${stderr.trim().slice(-500)}`;
}

/**
 * The attributes of a feature as they are stored: all of them, under their names as written, with empty values (null)
 * and texts of any length. Only what the database cannot hold changes: a NUL character is taken out of a text, and a
 * number that is not finite is kept as its text. A blank or over-long name refuses the file.
 */
export function cleanProperties(input: unknown): Record<string, Scalar | null> {
  const out: Record<string, Scalar | null> = {};
  if (typeof input !== 'object' || input === null) {
    return out;
  }
  for (const [key, value] of Object.entries(input)) {
    if (!key.trim() || key.length > MAX_ATTRIBUTE_NAME) {
      throw new Error(
        `${FILE_PROBLEM}The file has an attribute name that is blank or longer than ${MAX_ATTRIBUTE_NAME} characters: "${key.slice(0, 60)}"`,
      );
    }
    if (value === null || value === undefined) out[key] = null;
    else if (typeof value === 'number')
      out[key] = Number.isFinite(value) ? value : String(value);
    else if (typeof value === 'boolean') out[key] = value;
    else
      out[key] = (
        typeof value === 'string' ? value : JSON.stringify(value)
      ).replaceAll('\u0000', '');
  }
  return out;
}

/** The bounding box of GeoJSON coordinates (any nesting), in degrees. */
function extent(
  coordinates: unknown,
  box: [number, number, number, number],
): void {
  if (!Array.isArray(coordinates)) return;
  if (typeof coordinates[0] === 'number') {
    const x = coordinates[0];
    const y = coordinates[1] as number;
    if (x < box[0]) box[0] = x;
    if (y < box[1]) box[1] = y;
    if (x > box[2]) box[2] = x;
    if (y > box[3]) box[3] = y;
    return;
  }
  for (const part of coordinates) extent(part, box);
}

const mercatorY = (latitude: number): number =>
  RADIUS *
  Math.log(
    Math.tan(
      Math.PI / 4 +
        (Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, latitude)) * Math.PI) /
          360,
    ),
  );
const mercatorX = (longitude: number): number =>
  (RADIUS * Math.max(-180, Math.min(180, longitude)) * Math.PI) / 180;

/**
 * Reads one source. Runs on a thread of its own for a large file (below), or is called directly for a small one, where
 * starting a thread would cost more than the reading. `progress` is told how many more features were read.
 */
export async function readSource(
  job: ReaderJob,
  progress: (read: number) => void,
): Promise<ReaderMessage> {
  const collectors = new Map<number, AttributeCollector>();
  const client = new pg.Client({
    ...job.db,
    application_name: 'gis-portal-import-reader',
  });
  await client.connect();
  const child = spawn(job.command.file, job.command.args, {
    env: job.command.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on(
    'data',
    (chunk: Buffer) => (stderr = (stderr + chunk.toString()).slice(-2000)),
  );
  const exited = new Promise<string | null>((resolve) =>
    child.on('close', (code, signal) =>
      resolve(exitProblem(code, signal, stderr)),
    ),
  );
  try {
    const copy = client.query(
      copyFrom(
        `COPY ${job.table} (fid, source_no, family, cx, cy, size, geojson, properties) FROM STDIN (FORMAT csv)`,
      ),
    );
    const failed = new Promise<never>((_, reject) => copy.on('error', reject));
    failed.catch(() => undefined);
    let count = 0;
    let reported = 0;
    let batch = '';
    const flush = async (): Promise<void> => {
      if (batch && !copy.write(batch)) {
        await Promise.race([
          new Promise((resolve) => copy.once('drain', resolve)),
          failed,
        ]);
      }
      batch = '';
    };
    // Values that are empty are kept in the row but left out of the attribute statistics.
    const stated = (
      properties: Record<string, Scalar | null>,
    ): Record<string, Scalar> =>
      Object.fromEntries(
        Object.entries(properties).filter(
          (entry): entry is [string, Scalar] => entry[1] !== null,
        ),
      );
    const add = (
      family: number,
      geometry: { coordinates?: unknown } | null,
      properties: Record<string, Scalar | null>,
      propertiesText: string,
    ) => {
      const box: [number, number, number, number] = [
        Infinity,
        Infinity,
        -Infinity,
        -Infinity,
      ];
      if (geometry) extent(geometry.coordinates, box);
      const shaped = box[0] <= box[2];
      if (shaped) {
        // Centre and larger side in Web Mercator metres: what the zoom levels are worked out from.
        const [west, south, east, north] = [
          mercatorX(box[0]),
          mercatorY(box[1]),
          mercatorX(box[2]),
          mercatorY(box[3]),
        ];
        batch += `${job.firstId + count},${job.sourceNo},${family},${(west + east) / 2},${(south + north) / 2},${Math.max(east - west, north - south)},${csv(JSON.stringify(geometry))},${propertiesText}\n`;
      } else {
        // No shape (or an empty one): kept as a row without geometry.
        batch += `${job.firstId + count},${job.sourceNo},${NO_SHAPE},0,0,0,"null",${propertiesText}\n`;
      }
      const at = shaped ? family : NO_SHAPE;
      let collector = collectors.get(at);
      if (!collector) {
        collector = new AttributeCollector();
        collectors.set(at, collector);
      }
      collector.add(stated(properties));
      count += 1;
    };
    try {
      for await (const line of createInterface({
        input: child.stdout,
        crlfDelay: Infinity,
      })) {
        if (!line) continue;
        const feature = JSON.parse(line) as {
          geometry?: {
            type?: string;
            coordinates?: unknown;
            geometries?: { type?: string; coordinates?: unknown }[];
          } | null;
          properties?: unknown;
        };
        const geometry = feature.geometry;
        const properties = cleanProperties(feature.properties);
        const propertiesText = csv(
          JSON.stringify(properties).replaceAll('\\u0000', ''),
        );
        if (!geometry?.type) {
          add(NO_SHAPE, null, properties, propertiesText);
        } else if (geometry.type === 'GeometryCollection') {
          // Mixed geometry in one feature: each part goes to the layer of its own kind (none: a row without a shape).
          const parts = (geometry.geometries ?? []).filter(
            (part) => FAMILY_OF[part.type ?? ''],
          );
          for (const part of parts)
            add(FAMILY_OF[part.type!]!, part, properties, propertiesText);
          if (parts.length === 0)
            add(NO_SHAPE, null, properties, propertiesText);
        } else {
          const family = FAMILY_OF[geometry.type];
          add(
            family ?? NO_SHAPE,
            family ? geometry : null,
            properties,
            propertiesText,
          );
        }
        if (batch.length > 1_000_000) await flush();
        if (count - reported >= 10_000) {
          progress(count - reported);
          reported = count;
        }
      }
      await flush();
    } catch (error) {
      child.kill('SIGKILL');
      copy.destroy();
      throw error;
    }
    const problem = await exited;
    if (problem) {
      copy.destroy();
      throw new Error(problem);
    }
    await Promise.race([
      new Promise<void>((resolve) => copy.end(() => resolve())),
      failed,
    ]);
    return {
      type: 'done',
      read: count - reported,
      attributes: [...collectors].map(([family, collector]) => [
        family,
        collector.export(),
      ]),
    };
  } finally {
    await client.end().catch(() => undefined);
  }
}

if (!isMainThread && parentPort) {
  const port = parentPort;
  readSource(workerData as ReaderJob, (read) =>
    port.postMessage({ type: 'progress', read } satisfies ReaderMessage),
  )
    .then((message) => port.postMessage(message))
    .catch((error: unknown) =>
      port.postMessage({
        type: 'error',
        message: error instanceof Error ? error.message : String(error),
      } satisfies ReaderMessage),
    );
}
