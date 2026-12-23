import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import { LayersService, type Tile, numberOf } from './layers.service.js';

const config = {
  get: (key: string) => (key === 'TILE_CACHE_MB' ? 1 : 'http://martin:3010'),
} as never;
const tile = (bytes: number): Tile => ({
  body: Buffer.alloc(bytes),
  encoding: undefined,
});

/** The private tile cache, for the bookkeeping checks. */
type Cache = {
  tiles: Map<string, Tile | null>;
  tileBytes: number;
  remember(key: string, tile: Tile | null): void;
};

describe('LayersService tile cache', () => {
  it('counts a key stored again once, so the total does not drift up and empty the cache', () => {
    const cache = new LayersService(
      {} as never,
      {} as never,
      config,
    ) as unknown as Cache;
    for (let i = 0; i < 100; i++) cache.remember('same', tile(10_000));
    expect(cache.tileBytes).toBe(10_200);
    cache.remember('other', tile(1000));
    cache.remember('same', null);
    expect(cache.tileBytes).toBe(1200 + 200);
    // Stored again = most recently used: the other key is the first to go.
    expect([...cache.tiles.keys()]).toEqual(['other', 'same']);
  });

  it('drops the least recently used tiles past the budget, and keeps the count exact', () => {
    const cache = new LayersService(
      {} as never,
      {} as never,
      config,
    ) as unknown as Cache;
    for (let i = 0; i < 5; i++) cache.remember(`t${i}`, tile(300_000));
    expect([...cache.tiles.keys()]).toEqual(['t2', 't3', 't4']);
    expect(cache.tileBytes).toBe(3 * 300_200);
  });

  it('asks the tile server once for a tile many callers want at the same moment', async () => {
    const service = new LayersService({} as never, {} as never, config);
    const fetchTile = vi.fn(
      () =>
        new Promise<Tile>((resolve) => setTimeout(() => resolve(tile(5)), 5)),
    );
    (service as unknown as { fetchTile: typeof fetchTile }).fetchTile =
      fetchTile;
    const warm = await Promise.all(
      Array.from({ length: 10 }, () =>
        service.warm(7, 1, [77, 26, 77.0001, 26.0001]),
      ),
    );
    expect(warm).toHaveLength(10);
    // One tile per zoom (0 to 12) for a point-sized layer, each fetched once for all ten.
    expect(fetchTile).toHaveBeenCalledTimes(13);
  });
});

describe('numberOf', () => {
  it('reads a number attribute without failing on text a survey wrote into it', () => {
    const { sql, params } = new PgDialect().sqlToQuery(numberOf('area'));
    expect(sql).toMatch(
      /^CASE WHEN f\.properties ->> \$1 ~ \$2 THEN \(f\.properties ->> \$3\)::float8 END$/,
    );
    const pattern = new RegExp(params[1] as string);
    for (const ok of ['12', '-3.5', ' 4e10 ', '.5', '1.'])
      expect(pattern.test(ok)).toBe(true);
    for (const bad of [
      'abc',
      '12 m',
      '',
      '1e999',
      '1'.repeat(40),
      'NaN',
      'Infinity',
    ])
      expect(pattern.test(bad)).toBe(false);
  });
});

describe('LayersService form labels', () => {
  it("names the published form's own questions by key, from the published form only and not the file's columns", async () => {
    const execute = vi.fn().mockResolvedValue({
      rows: [
        { key: 'field_7', label: 'Remark', labelHi: 'टिप्पणी' },
        { key: 'image', label: 'Photo', labelHi: null },
      ],
    });
    const service = new LayersService(
      { execute } as never,
      {} as never,
      config,
    );
    const labels = await (
      service as unknown as { formLabels(): Promise<unknown> }
    ).formLabels();
    expect(labels).toEqual({
      field_7: { label: 'Remark', labelHi: 'टिप्पणी' },
      image: { label: 'Photo', labelHi: null },
    });
    const query = new PgDialect().sqlToQuery(execute.mock.calls[0]![0]).sql;
    expect(query).toContain("f.status = 'PUBLISHED'");
    expect(query).toContain("e->>'source' IS DISTINCT FROM 'FILE'");
  });
});
