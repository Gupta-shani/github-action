import { open } from 'node:fs/promises';

export interface ImageInfo {
  mime: string;
  ext: string;
  /** Pixel size from the image header; null when the header does not give it. */
  width: number | null;
  height: number | null;
  /** Where the photo was taken, from the GPS block the camera wrote into the file (JPEG only); null when there is none. */
  gps: { lat: number; lon: number; bearing: number | null } | null;
}

/** The camera's GPS position and heading from a JPEG's EXIF segment, or null. Read from the file itself, so the phone cannot claim another place. */
export function exifGps(
  b: Buffer,
): { lat: number; lon: number; bearing: number | null } | null {
  let i = 2;
  while (i + 10 < b.length && b[i] === 0xff) {
    const marker = b[i + 1]!;
    const length = b.readUInt16BE(i + 2);
    if (marker === 0xe1 && b.toString('latin1', i + 4, i + 10) === 'Exif\0\0')
      return gpsOf(b.subarray(i + 10, i + 2 + length));
    if (marker === 0xda) return null;
    i += 2 + length;
  }
  return null;
}

function gpsOf(
  t: Buffer,
): { lat: number; lon: number; bearing: number | null } | null {
  if (t.length < 8) return null;
  const little = t.toString('latin1', 0, 2) === 'II';
  if (!little && t.toString('latin1', 0, 2) !== 'MM') return null;
  const u16 = (o: number) => (little ? t.readUInt16LE(o) : t.readUInt16BE(o));
  const u32 = (o: number) => (little ? t.readUInt32LE(o) : t.readUInt32BE(o));
  const entries = (ifd: number): Map<number, number> => {
    const found = new Map<number, number>();
    if (ifd + 2 > t.length) return found;
    const count = Math.min(u16(ifd), 64);
    for (let n = 0; n < count && ifd + 2 + n * 12 + 12 <= t.length; n++)
      found.set(u16(ifd + 2 + n * 12), ifd + 2 + n * 12);
    return found;
  };
  const pointer = entries(u32(4)).get(0x8825);
  if (pointer === undefined) return null;
  const gps = entries(u32(pointer + 8));
  const text = (tag: number) =>
    gps.has(tag)
      ? t.toString('latin1', gps.get(tag)! + 8, gps.get(tag)! + 9)
      : null;
  const rational = (o: number) =>
    u32(o + 4) === 0 ? NaN : u32(o) / u32(o + 4);
  const rationals = (tag: number, n: number): number[] | null => {
    const entry = gps.get(tag);
    if (entry === undefined) return null;
    const at = u32(entry + 8);
    if (at + n * 8 > t.length) return null;
    return Array.from({ length: n }, (_, k) => rational(at + k * 8));
  };
  const dms = (
    tag: number,
    ref: string | null,
    negative: string,
  ): number | null => {
    const v = rationals(tag, 3);
    if (!v || !ref || v.some((x) => !Number.isFinite(x))) return null;
    const degrees = v[0]! + v[1]! / 60 + v[2]! / 3600;
    return ref === negative ? -degrees : degrees;
  };
  const lat = dms(2, text(1), 'S');
  const lon = dms(4, text(3), 'W');
  if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180)
    return null;
  const heading = rationals(17, 1)?.[0];
  return {
    lat,
    lon,
    bearing:
      heading !== undefined &&
      Number.isFinite(heading) &&
      heading >= 0 &&
      heading < 360
        ? heading
        : null,
  };
}

/** JPEG size from the first frame header (SOFn), skipping the segments before it (EXIF and the like). */
export function jpegSize(b: Buffer): [number, number] | null {
  let i = 2;
  while (i + 9 < b.length && b[i] === 0xff) {
    const marker = b[i + 1]!;
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc
    ) {
      return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
    }
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}

/** WebP size from its first chunk: lossy (VP8), lossless (VP8L) or extended (VP8X). */
export function webpSize(b: Buffer): [number, number] | null {
  const chunk = b.toString('ascii', 12, 16);
  if (chunk === 'VP8 ')
    return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  if (chunk === 'VP8L') {
    const v = b.readUInt32LE(21);
    return [(v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1];
  }
  if (chunk === 'VP8X')
    return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
  return null;
}

/** The image type and size from the file's first bytes, never from its name or what the phone claims. */
export async function imageInfo(path: string): Promise<ImageInfo | null> {
  const file = await open(path, 'r');
  try {
    // The JPEG frame header follows the EXIF segment, which is at most 64 KB.
    const head = Buffer.alloc(70 * 1024);
    const { bytesRead } = await file.read(head, 0, head.length, 0);
    const b = head.subarray(0, bytesRead);
    const info = (
      mime: string,
      ext: string,
      size: [number, number] | null,
    ): ImageInfo => {
      const ok = size && size[0] > 0 && size[1] > 0;
      return {
        mime,
        ext,
        width: ok ? size[0] : null,
        height: ok ? size[1] : null,
        gps: mime === 'image/jpeg' ? exifGps(b) : null,
      };
    };
    if (b.length < 30) return null;
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)
      return info('image/jpeg', 'jpg', jpegSize(b));
    if (
      b
        .subarray(0, 8)
        .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    ) {
      return info('image/png', 'png', [b.readUInt32BE(16), b.readUInt32BE(20)]);
    }
    if (
      b.toString('ascii', 0, 4) === 'RIFF' &&
      b.toString('ascii', 8, 12) === 'WEBP'
    )
      return info('image/webp', 'webp', webpSize(b));
    return null;
  } finally {
    await file.close();
  }
}
