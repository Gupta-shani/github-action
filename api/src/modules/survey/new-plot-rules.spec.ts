import type { SQL } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import {
  type NewPlotCheck,
  checkNewPlot,
  currentPlots,
  newPlotProblem,
} from './new-plot-rules.js';

const dialect = new PgDialect();
const text = (query: SQL) => dialect.sqlToQuery(query).sql;

/** A transaction that answers each query by what it asks (the first rule that matches), and keeps what was asked. */
function scripted(rules: [RegExp, object[]][]) {
  const queries: string[] = [];
  const execute = vi.fn(async (query: SQL) => {
    const asked = text(query);
    queries.push(asked);
    const rule = rules.find(([pattern]) => pattern.test(asked));
    return { rows: rule ? rule[1] : [] };
  });
  return { tx: { execute } as never, queries };
}

const fine: NewPlotCheck = {
  areaSqM: 100,
  perimeterM: 40,
  valid: true,
  tooSmall: false,
  thin: false,
  overlaps: [],
  outside: null,
  away: false,
};
const shape = sql`ST_GeomFromText('POLYGON((0 0,1 0,1 1,0 0))', 4326)`;

describe('newPlotProblem', () => {
  it('passes a plot that breaks no rule', () => {
    expect(newPlotProblem(fine)).toBeNull();
  });

  it('names the first rule broken, a crossing shape before anything else', () => {
    expect(newPlotProblem({ ...fine, valid: false, tooSmall: true })).toMatch(
      /cross each other/,
    );
    expect(newPlotProblem({ ...fine, tooSmall: true, thin: true })).toBe(
      'The plot is smaller than 1 sq m',
    );
    expect(newPlotProblem({ ...fine, thin: true })).toBe(
      'Part of the plot is narrower than 0.5 m',
    );
    expect(
      newPlotProblem({ ...fine, outside: { areaSqM: 3, geometry: {} } }),
    ).toMatch(/outside its file's area/);
    expect(newPlotProblem({ ...fine, away: true })).toMatch(
      /away from every file/,
    );
  });

  it('names the plot covered, by its number when it has one', () => {
    const overlap = {
      layerId: 5,
      featureId: 7,
      plotNo: '45',
      areaSqM: 2,
      geometry: {},
    };
    expect(newPlotProblem({ ...fine, overlaps: [overlap] })).toBe(
      'The new plot covers part of plot 45. Move its corners off that plot',
    );
    expect(
      newPlotProblem({ ...fine, overlaps: [{ ...overlap, plotNo: null }] }),
    ).toMatch(/covers part of another plot/);
  });
});

describe('currentPlots', () => {
  it('reads the plots near a box as they stand: approved shapes over imported ones, survey-made plots too, none taken away', () => {
    const query = text(currentPlots(5, sql`box`));
    expect(query).toContain('FROM gis.f_5 WHERE geom_3857 && box');
    expect(query).toContain('current_geom_3857 && box');
    expect(query).toContain('COALESCE(s.current_geometry, f.geom)');
    expect(query).toContain('s.gone_submission_id IS NULL');
  });
});

describe('checkNewPlot', () => {
  const measured: [RegExp, object[]] = [
    /AS "thinSqM"/,
    [{ valid: true, areaSqM: 120, perimeterM: 44, thinSqM: 0.01 }],
  ];
  const geos: [RegExp, object[]] = [
    /postgis_geos_version/,
    [{ version: '3.15.0' }],
  ];
  const importOf: [RegExp, object[]] = [/import_id::text/, [{ importId: '1' }]];
  const hull: [RegExp, object[]] = [/ST_AsEWKB/, [{ ewkb: '0101' }]];
  const target = (layerId: number) => ({
    layerId,
    surveyMade: false,
    placeCd: 30,
  });

  it('stops at the shape itself when its sides cross', async () => {
    const { tx, queries } = scripted([
      [
        /AS "thinSqM"/,
        [{ valid: false, areaSqM: 0, perimeterM: 0, thinSqM: null }],
      ],
    ]);
    const check = await checkNewPlot(tx, target(5), shape);
    expect(check.valid).toBe(false);
    expect(queries).toHaveLength(1);
  });

  it("checks a file's plot against that file's plots and its outline, worked out once per imported file", async () => {
    const overlap = {
      layerId: 5,
      featureId: 7,
      plotNo: '45',
      areaSqM: 2,
      geometry: {},
    };
    const rules: [RegExp, object[]][] = [
      measured,
      geos,
      importOf,
      hull,
      [/ST_Intersection/, [overlap]],
      [/ST_Difference/, [{ areaSqM: 4, geometry: { type: 'Polygon' } }]],
    ];
    const { tx, queries } = scripted(rules);
    const check = await checkNewPlot(tx, target(5), shape);
    expect(check.overlaps).toEqual([overlap]);
    expect(check.outside).toEqual({
      areaSqM: 4,
      geometry: { type: 'Polygon' },
    });
    expect(check.away).toBe(false);
    expect(
      queries.find((query) => query.includes('ST_Intersection')),
    ).toContain('gis.f_5');
    expect(queries.find((query) => query.includes('ST_AsEWKB'))).toContain(
      'ST_ConcaveHull',
    );
    // The same file again: its outline is not worked out again.
    const again = scripted(rules);
    await checkNewPlot(again.tx, target(5), shape);
    expect(again.queries.some((query) => query.includes('ST_AsEWKB'))).toBe(
      false,
    );
  });

  it('works the outline out again once the file is imported again', async () => {
    const first = scripted([
      measured,
      geos,
      [/import_id::text/, [{ importId: '1' }]],
      hull,
    ]);
    await checkNewPlot(first.tx, target(6), shape);
    const second = scripted([
      measured,
      geos,
      [/import_id::text/, [{ importId: '2' }]],
      hull,
    ]);
    await checkNewPlot(second.tx, target(6), shape);
    expect(second.queries.some((query) => query.includes('ST_AsEWKB'))).toBe(
      true,
    );
  });

  it('allows a hair outside the outline, so a corner snapped onto its edge passes', async () => {
    const { tx } = scripted([
      measured,
      geos,
      importOf,
      hull,
      [/ST_Difference/, [{ areaSqM: 0.05, geometry: {} }]],
    ]);
    expect((await checkNewPlot(tx, target(5), shape)).outside).toBeNull();
  });

  it('flags a plot too small or with a part too narrow', async () => {
    const { tx } = scripted([
      [
        /AS "thinSqM"/,
        [{ valid: true, areaSqM: 0.5, perimeterM: 3, thinSqM: 0.9 }],
      ],
      geos,
      importOf,
      hull,
    ]);
    const check = await checkNewPlot(tx, target(5), shape);
    expect(check.tooSmall).toBe(true);
    expect(check.thin).toBe(true);
  });

  it("checks a plot outside every file against the place's own files and requires it to touch one of the place or its villages", async () => {
    const { tx, queries } = scripted([
      measured,
      geos,
      importOf,
      hull,
      [/dataset_villages/, [{ id: 8 }, { id: 9 }]],
      [/geometry_type = 'POLYGON'/, [{ id: 8 }]],
      [/ST_DWithin/, [{ near: false }]],
    ]);
    const check = await checkNewPlot(
      tx,
      { layerId: 12, surveyMade: true, placeCd: 30 },
      shape,
    );
    expect(check.away).toBe(true);
    const overlap = queries.find((query) => query.includes('ST_Intersection'))!;
    expect(overlap).toContain('gis.f_12');
    expect(overlap).toContain('gis.f_8');
    expect(queries.find((query) => query.includes('ST_DWithin'))).toContain(
      'ST_GeomFromEWKB',
    );
  });

  it('checks a first plot outside every file before its layer exists', async () => {
    const { tx, queries } = scripted([
      measured,
      geos,
      importOf,
      hull,
      [/ST_DWithin/, [{ near: true }]],
    ]);
    const check = await checkNewPlot(
      tx,
      { layerId: null, surveyMade: true, placeCd: 30 },
      shape,
    );
    expect(check.away).toBe(false);
    expect(queries.some((query) => query.includes('ST_Intersection'))).toBe(
      false,
    );
  });
});
