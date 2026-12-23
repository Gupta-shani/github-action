import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { SurveyedPlotsService } from './surveyed-plots.service.js';
import type { PlotLayer } from '../visible-layers.js';

const layers = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock('../visible-layers.js', async (actual) => ({
  ...(await actual<typeof import('../visible-layers.js')>()),
  visibleLayers: vi.fn(async () => layers.list),
}));

describe('SurveyedPlotsService.plot', () => {
  /** The plot as SubmissionsService.plotIn answers it (masks applied there), and the published form. */
  const page = (values: Record<string, unknown>, hidden: string[]) => {
    const execute = vi.fn(async () => ({
      rows: [
        {
          fields: [
            {
              key: 'owner',
              label: 'Owner',
              source: 'FILE',
              attribute: 'Owner',
              type: 'TEXT',
              access: 'EDITABLE',
              required: false,
            },
            {
              key: 'area',
              label: 'Area',
              source: 'FILE',
              attribute: 'Area',
              type: 'DECIMAL',
              access: 'EDITABLE',
              required: false,
            },
          ],
        },
      ],
    }));
    const access = {
      tx: (_a: unknown, _c: unknown, run: (tx: unknown) => unknown) =>
        run({ execute }),
    };
    const submissions = {
      plotIn: vi.fn(async () => ({
        hidden,
        plot: { layerId: 5, featureId: 7, values },
      })),
    };
    const storage = {};
    return new SurveyedPlotsService(
      access as never,
      submissions as never,
      storage as never,
    ).plot({ userId: 36 } as never, {} as never, 5, 7);
  };

  it('names the plot by its number, and lists only the questions of columns the caller may see', async () => {
    const answer = await page({ Plot_No: '45', Area: 3 }, ['Owner']);
    expect(answer.plotNo).toBe('45');
    expect(answer.fields.map((field) => field.property)).toEqual(['Area']);
  });

  it('names the plot by its id when its number is hidden (the values then hold none)', async () => {
    const answer = await page({ Area: 3 }, ['Plot_No']);
    expect(answer.plotNo).toBe('#7');
    expect(answer.values).toEqual({ Area: 3 });
  });
});

describe('SurveyedPlotsService.list: schemes and villages apart', () => {
  const layer = (values: Partial<PlotLayer>): PlotLayer => ({
    layerId: 1,
    fileName: 'layout',
    zoneCd: 2,
    zoneName: 'Zone 1',
    schemeCd: 9,
    schemeName: 'AMBEDKAR',
    village: false,
    parents: [],
    featureCount: 10,
    plotNoKey: 'Plot_No',
    canApprove: true,
    canExport: true,
    hidden: [],
    maxRows: null,
    dataset: {
      name: 'layout',
      nodeCd: 9,
      status: 'READY',
      sourceFormat: 'GEOJSON',
      createdBy: 1,
    },
    ...values,
  });
  /** Every count query answers n = 3 (and `row`); the sql text of each query is kept to see which files it read. */
  const run = async (
    query: Record<string, unknown>,
    row: Record<string, unknown> = { layerId: 1 },
  ) => {
    const queries: string[] = [];
    const execute = vi.fn(async (q: { queryChunks?: unknown[] }) => {
      queries.push(JSON.stringify(q));
      return { rows: [{ n: 3, ...row }] };
    });
    const access = {
      tx: (_a: unknown, _c: unknown, work: (tx: unknown) => unknown) =>
        work({ execute }),
    };
    const service = new SurveyedPlotsService(
      access as never,
      {} as never,
      {} as never,
    );
    const answer = await service.list(
      { userId: 36 } as never,
      {} as never,
      {
        tab: 'pending',
        kind: 'scheme',
        page: 1,
        pageSize: 25,
        ...query,
      } as never,
    );
    return { answer, queries };
  };
  layers.list = [
    layer({}),
    layer({
      layerId: 2,
      fileName: 'Naini 2 Layout',
      zoneCd: 3,
      zoneName: 'Zone 3',
      schemeCd: 12,
      schemeName: 'Naini 2',
    }),
    // Village V4 lies in scheme 9; vetican v1 in schemes 12 and 18 (a village can lie in more than one).
    layer({
      layerId: 8,
      fileName: 'V4',
      zoneCd: null,
      zoneName: null,
      schemeCd: -34,
      schemeName: 'Village V4',
      village: true,
      parents: [
        { schemeCd: 9, name: 'AMBEDKAR', zoneCd: 2, zoneName: 'Zone 1' },
      ],
    }),
    layer({
      layerId: 9,
      fileName: 'vetican v1',
      zoneCd: null,
      zoneName: null,
      schemeCd: -35,
      schemeName: 'vetican v1',
      village: true,
      parents: [
        { schemeCd: 12, name: 'Naini 2', zoneCd: 3, zoneName: 'Zone 3' },
        { schemeCd: 18, name: 'Vetican', zoneCd: 17, zoneName: 'Zone 17' },
      ],
    }),
  ];

  it("lists only schemes' files on the schemes side, with both sides' counts for the switch", async () => {
    const { answer } = await run({});
    expect(answer.files.map((file) => file.layerId)).toEqual([1, 2]);
    expect(answer.schemes.map((scheme) => scheme.schemeCd)).toEqual([9, 12]);
    expect(answer.zones.map((zone) => zone.zoneCd)).toEqual([2, 3]);
    expect(answer.villages).toEqual([]);
    expect(answer.kinds).toEqual({ scheme: 3, village: 3 });
  });

  it("lists only villages' own files on the villages side, by the zones and schemes the villages lie in", async () => {
    const { answer } = await run({ kind: 'village' });
    expect(answer.files.map((file) => file.layerId)).toEqual([8, 9]);
    expect(answer.zones.map((zone) => zone.zoneCd)).toEqual([2, 3, 17]);
    expect(answer.schemes.map((scheme) => scheme.schemeCd)).toEqual([
      9, 12, 18,
    ]);
    expect(answer.villages).toEqual([
      { villageCd: -34, name: 'Village V4', schemeCds: [9] },
      { villageCd: -35, name: 'vetican v1', schemeCds: [12, 18] },
    ]);
    // Progress counts only the chosen side's plots: the villages' 20, never the schemes' too.
    expect(answer.progress.total).toBe(3 + 3);
  });

  it.each([
    ['a scheme a village lies in', { schemeCd: 18 }],
    ['a zone a village lies in', { zoneCd: 17 }],
    ['the village itself', { villageCd: -35 }],
  ])('reads only the files of the villages in %s', async (_name, filter) => {
    const { queries } = await run({ kind: 'village', ...filter });
    const read = queries.join(' ');
    expect(read).toMatch(/gis\.f_9\b/);
    expect(read).not.toMatch(/gis\.f_8\b/);
    expect(read).not.toMatch(/gis\.f_1\b/);
  });

  it("reads the scheme's own files only on the schemes side, never a village's lying in it", async () => {
    const { queries } = await run({ schemeCd: 9 });
    const read = queries.join(' ');
    expect(read).toMatch(/gis\.f_1\b/);
    expect(read).not.toMatch(/gis\.f_8\b/);
  });

  it("names a surveyed village plot by the zone and scheme its survey was made in, else by the village's schemes", async () => {
    const plot = { layerId: 9, featureId: 1, plotNo: '7', parentNo: null };
    const made = await run(
      { kind: 'village', tab: 'surveyed' },
      { ...plot, surveyZone: 'Zone 17', surveyScheme: 'Vetican' },
    );
    expect(made.answer.rows[0]).toMatchObject({
      zoneName: 'Zone 17',
      schemeName: 'Vetican',
      villageName: 'vetican v1',
    });
    expect(made.answer.rows[0]).not.toHaveProperty('surveyScheme');
    const unknown = await run(
      { kind: 'village', tab: 'surveyed' },
      { ...plot, surveyZone: null, surveyScheme: null },
    );
    expect(unknown.answer.rows[0]).toMatchObject({
      zoneName: 'Zone 3, Zone 17',
      schemeName: 'Naini 2, Vetican',
      villageName: 'vetican v1',
    });
  });

  it('gives no count for a side the person sees no file of', async () => {
    const saved = layers.list;
    layers.list = saved.filter((one) => !(one as PlotLayer).village);
    const { answer } = await run({});
    layers.list = saved;
    expect(answer.kinds).toEqual({ scheme: 3, village: null });
  });
});
