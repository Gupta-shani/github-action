import { t } from '../../core/i18n';

/** Measurements and coordinate formats on the WGS 84 ellipsoid / sphere. Positions are [longitude, latitude] in degrees. */
export type Position = [number, number];

const EARTH_RADIUS = 6371008.8;
const rad = (degrees: number) => (degrees * Math.PI) / 180;

/** Great-circle distance in metres. */
export function distance(a: Position, b: Position): number {
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function pathLength(points: Position[]): number {
  return points.slice(1).reduce((sum, point, index) => sum + distance(points[index]!, point), 0);
}

/** Area of a polygon on the sphere, in square metres (the ring need not be closed). */
export function ringArea(points: Position[]): number {
  if (points.length < 3) return 0;
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    total += rad(b[0] - a[0]) * (2 + Math.sin(rad(a[1])) + Math.sin(rad(b[1])));
  }
  return Math.abs((total * EARTH_RADIUS * EARTH_RADIUS) / 2);
}

/** Initial compass bearing from a to b, in degrees clockwise from north (0 to 360). */
export function bearing(a: Position, b: Position): number {
  const dLon = rad(b[0] - a[0]);
  const y = Math.sin(dLon) * Math.cos(rad(b[1]));
  const x =
    Math.cos(rad(a[1])) * Math.sin(rad(b[1])) -
    Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** The point `metres` away from `from` along the compass bearing `degrees`. */
export function destination(from: Position, degrees: number, metres: number): Position {
  const d = metres / EARTH_RADIUS;
  const b = rad(degrees);
  const lat1 = rad(from[1]);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(b));
  const lon2 =
    rad(from[0]) +
    Math.atan2(
      Math.sin(b) * Math.sin(d) * Math.cos(lat1),
      Math.cos(d) - Math.sin(lat1) * Math.sin(lat2),
    );
  return [(((lon2 * 180) / Math.PI + 540) % 360) - 180, (lat2 * 180) / Math.PI];
}

/** Do two sides of this outline cross (sides that share a corner do not count)? `closed`: the last corner joins the first. */
export function sidesCross(points: Position[], closed: boolean): boolean {
  const sides: [Position, Position][] = points
    .slice(1)
    .map((point, index): [Position, Position] => [points[index]!, point]);
  if (closed && points.length > 2) sides.push([points.at(-1)!, points[0]!]);
  const turn = (a: Position, b: Position, c: Position) =>
    Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  for (let i = 0; i < sides.length; i++) {
    for (let j = i + 1; j < sides.length; j++) {
      const adjacent = j === i + 1 || (closed && i === 0 && j === sides.length - 1);
      if (adjacent) continue;
      const [a, b] = sides[i]!;
      const [c, d] = sides[j]!;
      if (turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0) return true;
    }
  }
  return false;
}

/** A length for people, in the chosen language: 950 m, 12.34 km. */
export function formatLength(metres: number): string {
  return metres >= 1000
    ? t('{0} km', (metres / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 }))
    : t('{0} m', metres.toLocaleString('en-IN', { maximumFractionDigits: metres < 100 ? 1 : 0 }));
}

/** An area for people, in the chosen language: 5,000 sq m, 2.5 ha, 3.5 sq km. */
export function formatArea(squareMetres: number): string {
  if (squareMetres >= 1_000_000)
    return t(
      '{0} sq km',
      (squareMetres / 1_000_000).toLocaleString('en-IN', { maximumFractionDigits: 2 }),
    );
  if (squareMetres >= 10_000)
    return t(
      '{0} ha',
      (squareMetres / 10_000).toLocaleString('en-IN', { maximumFractionDigits: 2 }),
    );
  return t('{0} sq m', squareMetres.toLocaleString('en-IN', { maximumFractionDigits: 1 }));
}

export type CoordinateFormat = 'dd' | 'dms' | 'utm' | 'mercator';

export const COORDINATE_FORMATS: { value: CoordinateFormat; label: string }[] = [
  { value: 'dd', label: 'Latitude, longitude (WGS 84)' },
  { value: 'dms', label: 'Degrees, minutes, seconds' },
  { value: 'utm', label: 'UTM (WGS 84)' },
  { value: 'mercator', label: 'Web Mercator (EPSG:3857)' },
];

function dms(value: number, positive: string, negative: string): string {
  const abs = Math.abs(value);
  const degrees = Math.floor(abs);
  const minutes = Math.floor((abs - degrees) * 60);
  const seconds = (abs - degrees - minutes / 60) * 3600;
  return `${degrees}° ${String(minutes).padStart(2, '0')}′ ${seconds.toFixed(2).padStart(5, '0')}″ ${value >= 0 ? positive : negative}`;
}

/** Universal Transverse Mercator on WGS 84: zone, hemisphere, easting, northing. */
export function toUtm([lon, lat]: Position): {
  zone: number;
  north: boolean;
  easting: number;
  northing: number;
} {
  const a = 6378137;
  const f = 1 / 298.257223563;
  const k0 = 0.9996;
  const e2 = f * (2 - f);
  const ep2 = e2 / (1 - e2);
  const zone = Math.min(60, Math.max(1, Math.floor((lon + 180) / 6) + 1));
  const lon0 = rad((zone - 1) * 6 - 180 + 3);
  const phi = rad(lat);
  const n = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  const t = Math.tan(phi) ** 2;
  const c = ep2 * Math.cos(phi) ** 2;
  const A = Math.cos(phi) * (rad(lon) - lon0);
  const m =
    a *
    ((1 - e2 / 4 - (3 * e2 ** 2) / 64 - (5 * e2 ** 3) / 256) * phi -
      ((3 * e2) / 8 + (3 * e2 ** 2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * phi) +
      ((15 * e2 ** 2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * phi) -
      ((35 * e2 ** 3) / 3072) * Math.sin(6 * phi));
  const easting =
    k0 *
      n *
      (A +
        ((1 - t + c) * A ** 3) / 6 +
        ((5 - 18 * t + t ** 2 + 72 * c - 58 * ep2) * A ** 5) / 120) +
    500000;
  const northing =
    k0 *
      (m +
        n *
          Math.tan(phi) *
          (A ** 2 / 2 +
            ((5 - t + 9 * c + 4 * c ** 2) * A ** 4) / 24 +
            ((61 - 58 * t + t ** 2 + 600 * c - 330 * ep2) * A ** 6) / 720)) +
    (lat < 0 ? 10_000_000 : 0);
  return { zone, north: lat >= 0, easting, northing };
}

export function formatCoordinate(position: Position, format: CoordinateFormat): string {
  const [lon, lat] = position;
  switch (format) {
    case 'dms':
      return `${dms(lat, 'N', 'S')}, ${dms(lon, 'E', 'W')}`;
    case 'utm': {
      if (Math.abs(lat) > 84) return 'Outside the UTM range';
      const utm = toUtm(position);
      return `Zone ${utm.zone}${utm.north ? 'N' : 'S'}  ${utm.easting.toFixed(1)} E  ${utm.northing.toFixed(1)} N`;
    }
    case 'mercator': {
      const x = (rad(lon) * 6378137).toFixed(1);
      const y = (
        Math.log(Math.tan(Math.PI / 4 + rad(Math.max(-85.05, Math.min(85.05, lat))) / 2)) * 6378137
      ).toFixed(1);
      return `X ${x}  Y ${y}`;
    }
    default:
      return `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
  }
}

/** Reads "26.85, 80.95" or "26.85 80.95" (latitude first). Null when it is not a position on Earth. */
export function parseLatLon(input: string): Position | null {
  const parts = input
    .trim()
    .split(/[\s,;]+/)
    .map(Number);
  if (parts.length !== 2 || parts.some((part) => !Number.isFinite(part))) return null;
  const [lat, lon] = parts as [number, number];
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lon, lat] : null;
}
