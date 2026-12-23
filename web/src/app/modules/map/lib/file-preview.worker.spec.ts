import { strToU8, zipSync } from 'fflate';
import { vi } from 'vitest';
import type { PreviewFailure, PreviewRequest, PreviewResult } from './file-preview.types';

type Answer = PreviewResult | PreviewFailure;

/** Loads the worker's code with the worker globals stubbed, and gives a function that sends it one request. */
async function worker() {
  let handler!: (event: MessageEvent<PreviewRequest>) => void;
  const answers: Answer[] = [];
  vi.stubGlobal('addEventListener', (type: string, listener: typeof handler) => {
    if (type === 'message') handler = listener;
  });
  vi.stubGlobal('postMessage', (answer: Answer) => answers.push(answer));
  vi.resetModules();
  await import('./file-preview.worker');
  return async (files: { name: string; data: Uint8Array | string }[], maxFeatures = 1000): Promise<Answer> => {
    const before = answers.length;
    handler({
      data: {
        files: files.map(({ name, data }) => ({
          name,
          data: (typeof data === 'string' ? strToU8(data) : data).slice().buffer as ArrayBuffer,
        })),
        maxFeatures,
      },
    } as MessageEvent<PreviewRequest>);
    await vi.waitFor(() => expect(answers.length).toBe(before + 1));
    return answers.at(-1)!;
  };
}

const point = (n: number, extra: Record<string, unknown> = {}) => ({
  type: 'Feature',
  properties: { Plot_No: String(n), empty: '', ...extra },
  geometry: { type: 'Point', coordinates: [81.8 + n / 1000, 25.4] },
});
const KML = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <Placemark><name>Plot 7</name><Polygon><outerBoundaryIs><LinearRing><coordinates>
    81.8,25.4 81.81,25.4 81.81,25.41 81.8,25.4</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>
</Document></kml>`;

describe('file preview worker', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads a GeoJSON file: its layer, geometry kinds and the attributes that hold values', async () => {
    const send = await worker();
    const answer = (await send([
      { name: 'plots.geojson', data: JSON.stringify({ type: 'FeatureCollection', features: [point(1), point(2, { owner: 'A' })] }) },
    ])) as PreviewResult;
    expect(answer).toMatchObject({ ok: true, format: 'GeoJSON', total: 2, sampled: false, warnings: [] });
    expect(answer.layers).toEqual([{ name: 'plots', features: 2, geometry: ['Point'], attributes: ['Plot_No', 'owner'] }]);
  });

  it('takes a lone Feature or a bare geometry as a one-feature layer', async () => {
    const send = await worker();
    expect(await send([{ name: 'one.json', data: JSON.stringify(point(1)) }])).toMatchObject({ ok: true, total: 1 });
    const bare = await send([{ name: 'bare.json', data: JSON.stringify(point(1).geometry) }]);
    expect(bare).toMatchObject({ ok: true, total: 1, layers: [{ geometry: ['Point'], attributes: [] }] });
  });

  it('draws only the first features of a large file, and says it is a sample', async () => {
    const send = await worker();
    const many = { type: 'FeatureCollection', features: Array.from({ length: 5 }, (_, n) => point(n)) };
    const answer = (await send([{ name: 'many.geojson', data: JSON.stringify(many) }], 3)) as PreviewResult;
    expect([answer.total, answer.data.features.length, answer.sampled]).toEqual([5, 3, true]);
  });

  it('reads a KML file and the KML inside a KMZ', async () => {
    const send = await worker();
    expect(await send([{ name: 'plot.kml', data: KML }])).toMatchObject({
      ok: true, format: 'KML', total: 1, layers: [{ name: 'plot', geometry: ['Polygon'] }],
    });
    const kmz = zipSync({ 'doc.kml': strToU8(KML) });
    expect(await send([{ name: 'plot.kmz', data: kmz }])).toMatchObject({ ok: true, format: 'KMZ', total: 1 });
    expect(await send([{ name: 'empty.kmz', data: zipSync({ 'readme.txt': strToU8('x') }) }])).toEqual({
      ok: false, message: 'The KMZ file holds no KML document',
    });
  });

  it('names the Shapefile parts that are missing, and a ZIP without a Shapefile', async () => {
    const send = await worker();
    expect(await send([{ name: 'plots.shp', data: new Uint8Array(100) }, { name: 'plots.prj', data: 'GEOGCS' }])).toEqual({
      ok: false, message: 'A Shapefile needs its .shp, .shx and .dbf files together. Missing: .shx, .dbf',
    });
    expect(await send([{ name: 'plots.zip', data: zipSync({ 'notes.txt': strToU8('x') }) }])).toEqual({
      ok: false, message: 'The ZIP holds no Shapefile (.shp)',
    });
  });

  it('refuses a file without features, a type it cannot read, and a damaged file in plain words', async () => {
    const send = await worker();
    expect(await send([{ name: 'none.geojson', data: '{"type":"FeatureCollection","features":[]}' }])).toEqual({
      ok: false, message: 'The file holds no features with a geometry',
    });
    expect(await send([{ name: 'plots.csv', data: 'a,b' }])).toMatchObject({ ok: false, message: expect.stringContaining('not supported') });
    expect(await send([{ name: 'other.json', data: '{"type":"Topology"}' }])).toEqual({ ok: false, message: 'This is not a GeoJSON document' });
    expect(await send([{ name: 'broken.geojson', data: '{"type": "Feat' }])).toEqual({
      ok: false,
      message: 'The file could not be read. It is damaged or not the kind of file its name says. Check that it opens in a GIS program',
    });
    expect(await send([{ name: 'text.kml', data: '<html></html>' }])).toEqual({ ok: false, message: 'This is not a KML document' });
  });
});
