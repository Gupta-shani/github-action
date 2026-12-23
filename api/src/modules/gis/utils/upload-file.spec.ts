import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkUpload,
  documentProblem,
  extractEntries,
  unpackLimit,
} from './upload-file.js';
import { zip } from './zip.fixture-spec.js';

const MB = 1024 * 1024;

const KML =
  '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document/></kml>';
const VRT =
  '<OGRVRTDataSource><OGRVRTLayer name="x"><SrcDataSource>/vsicurl/http://martin:3010/</SrcDataSource></OGRVRTLayer></OGRVRTDataSource>';

describe('documentProblem', () => {
  it('accepts KML after an XML declaration, comments and a namespace prefix', () => {
    expect(documentProblem(KML, 'kml')).toBeNull();
    expect(
      documentProblem(
        '<?xml version="1.0"?>\n<!-- made by QGIS -->\n<!-- 2 -->\n<kml:kml xmlns:kml="x">',
        'kml',
      ),
    ).toBeNull();
    expect(documentProblem('<kml>', 'kml')).toBeNull();
  });

  it('refuses a GDAL VRT or any other XML, even one that mentions <kml> later', () => {
    expect(documentProblem(VRT, 'kml')).toMatch(/not a KML/);
    expect(documentProblem(`<kml><!-- ${VRT} --></kml>`, 'kml')).toMatch(
      /not a KML/,
    );
    expect(documentProblem('<gpx><kml></kml></gpx>', 'kml')).toMatch(
      /not a KML/,
    );
    expect(
      documentProblem(
        '<!DOCTYPE kml [<!ENTITY x SYSTEM "file:///etc/passwd">]><kml>',
        'kml',
      ),
    ).toMatch(/not a KML/);
    expect(documentProblem('<kmlx>', 'kml')).toMatch(/not a KML/);
  });

  it('wants GeoJSON to start with an object', () => {
    expect(
      documentProblem('{"type":"FeatureCollection"}', 'geojson'),
    ).toBeNull();
    expect(documentProblem(VRT, 'geojson')).toMatch(/not a GeoJSON/);
    expect(documentProblem('[1,2]', 'geojson')).toMatch(/not a GeoJSON/);
  });
});

describe('unpackLimit', () => {
  it('allows 100 times the archive, at least 50 MB, never above the hard cap', () => {
    expect(unpackLimit(1000, 2400 * MB)).toBe(50 * MB);
    expect(unpackLimit(10 * MB, 2400 * MB)).toBe(1000 * MB);
    expect(unpackLimit(200 * MB, 2400 * MB)).toBe(2400 * MB);
  });
});

describe('checkUpload', () => {
  let tmp: string;
  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), 'upload-file-'));
  });
  afterEach(() => rm(tmp, { recursive: true, force: true }));

  const file = async (name: string, content: Buffer | string) => {
    const path = join(tmp, name);
    await writeFile(path, content);
    return path;
  };

  it('accepts a KML with a declaration and comments, and refuses a VRT named .kml', async () => {
    await expect(
      checkUpload(await file('a.kml', `﻿${KML}`), 'a.kml', 100 * MB),
    ).resolves.toMatchObject({ format: 'KML' });
    await expect(
      checkUpload(await file('b.kml', VRT), 'b.kml', 100 * MB),
    ).rejects.toThrow(/not a KML/);
  });

  it('passes over what macOS adds to a ZIP instead of refusing it', async () => {
    const path = await file(
      'mac.zip',
      zip({
        'plots.geojson': '{}',
        '__MACOSX/._plots.geojson': 'x',
        '__MACOSX/': '',
        'dir/._other.kml': 'x',
      }),
    );
    await expect(checkUpload(path, 'mac.zip', 100 * MB)).resolves.toEqual({
      format: 'GEOJSON',
      extension: 'zip',
      entries: ['plots.geojson'],
    });
  });

  it('refuses a ZIP that unpacks to far more than 100 times its size, even under the hard cap', async () => {
    const path = await file(
      'bomb.zip',
      zip({ 'a.geojson': Buffer.alloc(60 * MB, 32) }),
    );
    await expect(checkUpload(path, 'bomb.zip', 1000 * MB)).rejects.toThrow(
      /unpacks to more data/,
    );
  });

  it('stops unpacking at the ratio limit whatever sizes the archive claims', async () => {
    const path = await file(
      'bomb.zip',
      zip({ 'a.geojson': Buffer.alloc(60 * MB, 32) }),
    );
    // Claims a tiny size in the central directory: unpacking still stops (the size check or the meter).
    const lying = await readFile(path);
    const central = lying.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    lying.writeUInt32LE(10, central + 24);
    await writeFile(path, lying);
    await expect(
      extractEntries(
        path,
        new Map([['a.geojson', join(tmp, 'out')]]),
        1000 * MB,
      ),
    ).rejects.toThrow();
  });
});
