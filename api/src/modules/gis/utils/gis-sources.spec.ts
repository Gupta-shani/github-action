import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  GdalInput,
  GdalService,
  OgrLayerInfo,
} from '../services/gdal.service.js';
import { ImportProblem, openSources } from './gis-sources.js';
import { zip } from './zip.fixture-spec.js';

const layer = (name: string): OgrLayerInfo => ({
  name,
  featureCount: 3,
  fields: [],
  crs: 'EPSG:4326',
  extent: [77, 26, 78, 27],
});

describe('openSources', () => {
  let dir: string;
  let asked: GdalInput[];
  let layers: OgrLayerInfo[];
  const gdal = {
    workPath: (path: string) => path,
    info: (input: GdalInput) => {
      asked.push(input);
      return Promise.resolve(layers);
    },
  } as unknown as GdalService;
  const open = (
    extension: string,
    entries: string[],
    fileName = `upload.${extension}`,
  ) =>
    openSources(
      gdal,
      {
        dir,
        extension,
        entries,
        fileName,
        format: 'GEOJSON',
        maxUnpacked: 100 * 1024 * 1024,
      },
      [],
    );

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'gis-sources-'));
    asked = [];
    layers = [layer('plots')];
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('reads each file of a ZIP with the driver of its kind', async () => {
    await writeFile(
      join(dir, 'input.zip'),
      zip({
        'a.geojson': ' {"type":"FeatureCollection"}',
        'b.kml': '<?xml version="1.0"?><kml/>',
      }),
    );
    const sources = await open('zip', ['a.geojson', 'b.kml']);
    expect(asked.map((input) => input.driver)).toEqual(['GeoJSON', 'LIBKML']);
    expect(sources.map((source) => [source.name, source.driver])).toEqual([
      ['a', 'GeoJSON'],
      ['b', 'LIBKML'],
    ]);
  });

  it('refuses a ZIP entry whose content is not what its name says, before GDAL sees it', async () => {
    await writeFile(
      join(dir, 'input.zip'),
      zip({
        'trap.kml':
          '<OGRVRTDataSource><OGRVRTLayer name="x"/></OGRVRTDataSource>',
      }),
    );
    await expect(open('zip', ['trap.kml'])).rejects.toThrow(ImportProblem);
    await writeFile(
      join(dir, 'input.zip'),
      zip({ 'trap.json': '<OGRVRTDataSource/>' }),
    );
    await expect(open('zip', ['trap.json'])).rejects.toThrow(
      /is not a GeoJSON document/,
    );
    expect(asked).toEqual([]);
  });

  it('reads a single KML or KMZ with LIBKML', async () => {
    await open('kmz', []);
    await open('kml', []);
    expect(asked.map((input) => input.driver)).toEqual(['LIBKML', 'LIBKML']);
  });

  it('refuses a layer whose name would be read as a GDAL option', async () => {
    layers = [layer('ok'), layer('-oo')];
    await expect(open('kml', [])).rejects.toThrow(/starting with "-"/);
  });
});
