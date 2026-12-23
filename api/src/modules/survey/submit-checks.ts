import { BadRequestException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Tx } from '../auth/services/auth-audit.service.js';

const SHAPES = [
  'Point',
  'MultiPoint',
  'LineString',
  'MultiLineString',
  'Polygon',
  'MultiPolygon',
];
export const MAX_VERTICES = 20_000;
const MAX_DEPTH = 4;
/** The map projection (web Mercator) ends here; a point beyond cannot be drawn or stored for the map. */
const MAX_LAT = 85.05;
const refuse = (message: string): never => {
  throw new BadRequestException(message);
};

/** A shape from a phone: a known GeoJSON type, plain coordinates in range, a bounded number of vertices. The database checks the rest. */
export function checkShape(shape: unknown): void {
  const { type, coordinates } = (shape ?? {}) as {
    type?: unknown;
    coordinates?: unknown;
  };
  if (typeof type !== 'string' || !SHAPES.includes(type))
    refuse('The shape must be a point, line or polygon (GeoJSON)');
  let vertices = 0;
  const walk = (node: unknown, depth: number): void => {
    if (!Array.isArray(node) || depth > MAX_DEPTH)
      return refuse('The shape has no valid coordinates');
    if (typeof node[0] === 'number') {
      const [lon, lat] = node as number[];
      if (
        node.length < 2 ||
        node.length > 3 ||
        !node.every(Number.isFinite) ||
        Math.abs(lon!) > 180 ||
        Math.abs(lat!) > MAX_LAT
      ) {
        refuse('The shape has a coordinate outside the earth');
      }
      if (++vertices > MAX_VERTICES)
        refuse(`The shape has more than ${MAX_VERTICES} points`);
      return;
    }
    for (const child of node) walk(child, depth + 1);
  };
  walk(coordinates, 0);
}

/** A GeoJSON shape as a 2D WGS 84 geometry (a phone may send heights; the columns are 2D). */
export const geoJson = (g: unknown) =>
  sql`ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(g)}), 4326))`;

/** The database's own reason, under the wrappers (Drizzle's message holds the whole query). */
const reasonOf = (error: unknown): string =>
  error instanceof Error
    ? error.cause
      ? reasonOf(error.cause)
      : error.message
    : String(error);

/** Checks a shape, then lets PostGIS read it: only a refusal of the shape itself is "not valid GeoJSON"; any other database error stays the server's. */
export async function parseShape(
  tx: Pick<Tx, 'execute'>,
  geometry: unknown,
  what = 'The shape',
): Promise<void> {
  checkShape(geometry);
  try {
    await tx.execute(
      sql`SELECT ST_GeomFromGeoJSON(${JSON.stringify(geometry)})`,
    );
  } catch (error) {
    if (
      /geojson|parse error|invalid geometry|geometry requires/i.test(
        reasonOf(error),
      )
    )
      throw new BadRequestException(`${what} is not valid GeoJSON`);
    throw error;
  }
}

const SKEW_MS = 300_000;
const OFFLINE_MAX_AGE_MS = 7 * 86_400_000;

/**
 * Is the phone's clock wrong? Online, it is compared with the server's. A survey kept offline cannot be (the phone says how
 * long it waited), so the satellite clock of its GPS fix stands in: without a fix time, or when it differs, or when the
 * survey is from the future or over a week old, the clock counts as wrong. Claiming "offline" no longer skips the check.
 */
export function clockIsOff(p: {
  deviceMs: number;
  nowMs: number;
  sentOffline: boolean;
  fixMs: number | null;
}): boolean {
  if (!p.sentOffline) return Math.abs(p.nowMs - p.deviceMs) > SKEW_MS;
  return (
    p.fixMs === null ||
    Math.abs(p.deviceMs - p.fixMs) > SKEW_MS ||
    p.deviceMs > p.nowMs + SKEW_MS ||
    p.nowMs - p.deviceMs > OFFLINE_MAX_AGE_MS
  );
}
