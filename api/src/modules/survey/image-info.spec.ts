import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exifGps, imageInfo } from './image-info.js';

const u16be = (n: number) => [n >> 8, n & 0xff];
const u24le = (n: number) => [n & 0xff, (n >> 8) & 0xff, n >> 16];
const pad = (bytes: number[], to = 40) =>
  Buffer.from([...bytes, ...new Array(Math.max(0, to - bytes.length)).fill(0)]);

/** A JPEG head as a phone writes it: SOI, a large EXIF segment, a Huffman table, then the frame header. */
function jpeg(width: number, height: number): Buffer {
  const exif = new Array(60_000).fill(0x45);
  return pad([
    0xff,
    0xd8,
    0xff,
    0xe1,
    ...u16be(exif.length + 2),
    ...exif,
    0xff,
    0xc4,
    ...u16be(4),
    0,
    0,
    0xff,
    0xc0,
    ...u16be(17),
    8,
    ...u16be(height),
    ...u16be(width),
    3,
  ]);
}

describe('imageInfo', () => {
  let dir: string;
  const file = async (name: string, bytes: Buffer) => {
    const path = join(dir, name);
    await writeFile(path, bytes);
    return path;
  };
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'image-info-'));
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('reads a JPEG size past the EXIF segment', async () => {
    expect(await imageInfo(await file('a.jpg', jpeg(1600, 1200)))).toEqual({
      mime: 'image/jpeg',
      ext: 'jpg',
      width: 1600,
      height: 1200,
      gps: null,
    });
  });

  it('reads a PNG size from its header', async () => {
    const png = pad([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48,
      0x44, 0x52, 0, 0, 0x03, 0x20, 0, 0, 0x02, 0x58,
    ]);
    expect(await imageInfo(await file('a.png', png))).toEqual({
      mime: 'image/png',
      ext: 'png',
      width: 800,
      height: 600,
      gps: null,
    });
  });

  it('reads an extended WebP size', async () => {
    const webp = pad([
      ...Buffer.from('RIFF'),
      0,
      0,
      0,
      0,
      ...Buffer.from('WEBPVP8X'),
      10,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      ...u24le(1599),
      ...u24le(899),
    ]);
    expect(await imageInfo(await file('a.webp', webp))).toEqual({
      mime: 'image/webp',
      ext: 'webp',
      width: 1600,
      height: 900,
      gps: null,
    });
  });

  it('keeps a JPEG without a readable frame header, with no size', async () => {
    expect(
      await imageInfo(await file('b.jpg', pad([0xff, 0xd8, 0xff, 0x00]))),
    ).toEqual({
      mime: 'image/jpeg',
      ext: 'jpg',
      width: null,
      height: null,
      gps: null,
    });
  });

  it('refuses a file that is not an image', async () => {
    expect(
      await imageInfo(
        await file('a.txt', pad([...Buffer.from('hello, not a photo at all')])),
      ),
    ).toBeNull();
  });
});

/** A JPEG whose EXIF segment holds a GPS block (little-endian): 28°36'30" N, 77°12'0" E, heading 90°. */
function jpegWithGps(): Buffer {
  const tiff = Buffer.alloc(200);
  tiff.write('II', 0);
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x8825, 10);
  tiff.writeUInt16LE(4, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt32LE(26, 18);
  tiff.writeUInt32LE(0, 22);
  const gps = (
    n: number,
    tag: number,
    type: number,
    count: number,
    value: number,
    at: number,
  ) => {
    tiff.writeUInt16LE(tag, at);
    tiff.writeUInt16LE(type, at + 2);
    tiff.writeUInt32LE(count, at + 4);
    tiff.writeUInt32LE(value, at + 8);
    void n;
  };
  tiff.writeUInt16LE(5, 26);
  gps(0, 1, 2, 2, 'N'.charCodeAt(0), 28);
  gps(0, 2, 5, 3, 90, 40);
  gps(0, 3, 2, 2, 'E'.charCodeAt(0), 52);
  gps(0, 4, 5, 3, 120, 64);
  gps(0, 17, 5, 1, 150, 76);
  tiff.writeUInt32LE(0, 88);
  const rationals = (at: number, values: number[]) =>
    values.forEach((v, k) => {
      tiff.writeUInt32LE(v, at + k * 8);
      tiff.writeUInt32LE(1, at + k * 8 + 4);
    });
  rationals(90, [28, 36, 30]);
  rationals(120, [77, 12, 0]);
  rationals(150, [90]);
  const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const length = Buffer.from(u16be(exif.length + 2));
  return Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe1]),
    length,
    exif,
    Buffer.from([0xff, 0xc0, ...u16be(17), 8, ...u16be(10), ...u16be(10), 3]),
    Buffer.alloc(40),
  ]);
}

describe('exifGps', () => {
  it('reads the position and heading the camera wrote', () => {
    const gps = exifGps(jpegWithGps());
    expect(gps?.lat).toBeCloseTo(28.608333, 5);
    expect(gps?.lon).toBeCloseTo(77.2, 5);
    expect(gps?.bearing).toBe(90);
  });
  it('is null for a JPEG with no GPS block, and never throws on rubbish', () => {
    expect(exifGps(jpeg(10, 10))).toBeNull();
    expect(
      exifGps(
        Buffer.from([
          0xff,
          0xd8,
          0xff,
          0xe1,
          0,
          20,
          ...Buffer.from('Exif\0\0'),
          1,
          2,
          3,
        ]),
      ),
    ).toBeNull();
  });
});
