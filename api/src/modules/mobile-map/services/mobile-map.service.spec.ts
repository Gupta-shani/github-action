import { describe, expect, it } from 'vitest';
import type { GisAccess } from '../../gis/services/gis-access.service.js';
import type { LayersService } from '../../gis/services/layers.service.js';
import { defaultStyle } from '../../gis/utils/style.js';
import { MobileMapService } from './mobile-map.service.js';

const actor = {} as never;
const client = {} as never;
/** A database that answers its queries with these rows, one list per query in order (none after the last). */
const accessWith = (...answers: unknown[][]) => {
  const left = [...answers];
  return {
    tx: (_a: unknown, _c: unknown, work: (tx: unknown) => unknown) =>
      work({ execute: async () => ({ rows: left.shift() ?? [] }) }),
  } as unknown as GisAccess;
};
const layer = (id: number, version = 1, extra = {}) => ({
  id,
  name: `L${id}`,
  datasetName: `File ${id}`,
  geometryType: 'LINE',
  bbox: [77, 22, 78, 24],
  style: defaultStyle('LINE', id),
  attributes: [],
  version,
  ...extra,
});

describe('MobileMapService', () => {
  it('groups the schemes under their zones, in the order the database gives', async () => {
    const rows = [
      { zoneCd: 21, zoneName: 'Kanpur', schemeCd: 32, schemeName: 'Kalyanpur' },
      { zoneCd: 20, zoneName: 'Lucknow', schemeCd: 30, schemeName: 'BKT' },
      {
        zoneCd: 20,
        zoneName: 'Lucknow',
        schemeCd: 31,
        schemeName: 'Malihabad',
      },
    ];
    expect(
      await new MobileMapService(accessWith(rows), {} as LayersService).places(
        actor,
        client,
      ),
    ).toEqual([
      { cd: 21, name: 'Kanpur', schemes: [{ cd: 32, name: 'Kalyanpur' }] },
      {
        cd: 20,
        name: 'Lucknow',
        schemes: [
          { cd: 30, name: 'BKT' },
          { cd: 31, name: 'Malihabad' },
        ],
      },
    ]);
  });

  it('answers a scheme bottom layer first, with the joint extent, the attribute types and one tile address', async () => {
    const labelled = {
      ...defaultStyle('POLYGON', 1),
      label: {
        ...defaultStyle('POLYGON', 1).label,
        enabled: true,
        attribute: 'NAME',
      },
    };
    const layers = {
      forScheme: async (_a: unknown, _c: unknown, schemeCd: number) => {
        expect(schemeCd).toBe(11);
        return [
          layer(2, 3),
          layer(1, 1, {
            geometryType: 'POLYGON',
            bbox: [76, 23, 77.5, 23.5],
            style: labelled,
            attributes: [
              { name: 'NAME', type: 'string', count: 9, distinct: 9, top: [] },
            ],
          }),
        ];
      },
    } as unknown as LayersService;
    const answer = await new MobileMapService({} as GisAccess, layers).scheme(
      actor,
      client,
      11,
    );
    expect([answer.bbox, answer.maxzoom]).toEqual([[76, 22, 78, 24], 16]);
    expect(
      answer.layers.map((l) => [l.id, l.file, l.attributes, l.source]),
    ).toEqual([
      [1, 'File 1', [{ name: 'NAME', type: 'string' }], 0],
      [2, 'File 2', [], 0],
    ]);
    expect(answer.sources).toEqual([
      `/api/v1/gis/layers/tiles/{z}/{x}/{y}?v=1.3&l=${encodeURIComponent('[[1,["NAME"]],[2,[]]]')}`,
    ]);
  });

  it('splits more than 60 layers over several tile addresses, as one tile request holds 60 at most', async () => {
    const layers = {
      forScheme: async () =>
        Array.from({ length: 61 }, (_, i) => layer(61 - i)),
    } as unknown as LayersService;
    const answer = await new MobileMapService({} as GisAccess, layers).scheme(
      actor,
      client,
      11,
    );
    expect(answer.sources.length).toBe(2);
    expect(
      answer.layers.filter((l) => l.source === 1).map((l) => l.id),
    ).toEqual([61]);
    expect(decodeURIComponent(answer.sources[1]!)).toContain('l=[[61,[]]]');
  });

  it('answers an empty scheme without tile addresses', async () => {
    const layers = { forScheme: async () => [] } as unknown as LayersService;
    expect(
      await new MobileMapService({} as GisAccess, layers).scheme(
        actor,
        client,
        11,
      ),
    ).toEqual({ bbox: null, maxzoom: 16, sources: [], layers: [] });
  });
});
