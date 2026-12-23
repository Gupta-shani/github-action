import 'reflect-metadata';
import { createHash } from 'node:crypto';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import type { PlotShapeDto } from '../dto/survey.dto.js';
import { SubmissionsService, notTouching } from './submissions.service.js';
import { usedPlotNumbers } from '../survey-place.js';

const dialect = new PgDialect();

describe('SubmissionsService.changeOnMap', () => {
  const access = { tx: vi.fn() };
  const service = new SubmissionsService(access as never);
  const change = (extra: Partial<PlotShapeDto>) => () =>
    service.changeOnMap(
      { userId: 38 } as never,
      {} as never,
      {
        clientUuid: '6f1c2a40-1b2c-4d5e-8f90-123456789abc',
        layerId: 72,
        featureId: 20000021,
        baseVersion: 0,
        ...extra,
      } as PlotShapeDto,
    );

  it('refuses a join that does not name the version of every plot joined (it is saved without review)', () => {
    expect(
      change({ kind: 'MERGE', joinWith: [20000022], plotNo: '45' }),
    ).toThrow('joinVersions');
    expect(access.tx).not.toHaveBeenCalled();
  });

  it('refuses a boundary change, with or without a new boundary (the web map no longer changes boundaries)', () => {
    expect(change({ kind: 'EDIT' })).toThrow(
      'cannot be changed on the web map',
    );
    expect(
      change({
        kind: 'EDIT',
        geometry: { type: 'Polygon', coordinates: [] } as never,
      }),
    ).toThrow('cannot be changed on the web map');
    expect(access.tx).not.toHaveBeenCalled();
  });

  it('opens the save for a join that names the versions', () => {
    void change({
      kind: 'MERGE',
      joinWith: [20000022],
      joinVersions: [3],
      plotNo: '45',
    })();
    expect(access.tx).toHaveBeenCalledOnce();
  });
});

describe('notTouching', () => {
  const plots = [
    { id: 908, plotNo: '908' },
    { id: 1936, plotNo: null },
    { id: 1305, plotNo: '1305' },
  ];

  it('names each plot that does not touch the first one picked, by its number or else its id', () => {
    expect(notTouching(plots, [3])).toBe(
      'The plots to merge must touch each other: plot 1305 does not touch plot 908. Click it again to take it out',
    );
    expect(notTouching(plots, [2, 3])).toContain(
      'plot 1936, 1305 does not touch plot 908',
    );
  });
});

describe('SubmissionsService.review', () => {
  /** The database answers each statement in turn: the survey, the file's place, then what the test gives. */
  const review = (...later: object[][]) => {
    const answers = [
      [{ layerId: 5, schemeCd: 30 }],
      [{ live: true, nodeCd: 30 }],
      [{ layerId: 5, nodeCd: 30 }],
      ...later,
    ];
    const execute = vi.fn(async () => ({ rows: answers.shift() ?? [] }));
    const access = {
      tx: (_a: unknown, _c: unknown, run: (tx: unknown) => unknown) =>
        run({ execute }),
      decideAt: vi.fn(async () => ({ allowed: true })),
      decideEach: vi.fn(
        async () => new Map([[5, { allowed: fileSeen, obligations: {} }]]),
      ),
      refusalMessage: vi.fn(),
    };
    return new SubmissionsService(access as never).review(
      { userId: 36 } as never,
      {} as never,
      9,
      { decision: 'APPROVE' },
    );
  };
  let fileSeen = true;

  it('is not found when the caller may not see the file on the map', async () => {
    fileSeen = false;
    await expect(review()).rejects.toThrow('Survey not found');
    fileSeen = true;
  });

  it('refuses a person who holds the permission but is not listed as a reviewer of the scheme', async () => {
    // the lock, then the listing (none)
    await expect(review([], [])).rejects.toThrow(
      'You are not a reviewer for this scheme',
    );
  });

  it('lets a listed reviewer go on to the survey itself', async () => {
    // the lock, then listed, then the survey, which was decided already
    await expect(
      review(
        [],
        [{ '?column?': 1 }],
        [{ status: 'APPROVED', reviewer: 'Someone' }],
      ),
    ).rejects.toThrow('Already approved by Someone');
  });

  it('reads the listing under the scheme lock, so a reviewer taken off meanwhile decides nothing', async () => {
    const queries: string[] = [];
    const answers = [
      [{ layerId: 5, schemeCd: 30 }],
      [{ live: true, nodeCd: 30 }],
      [{ layerId: 5, nodeCd: 30 }],
      [],
      [],
    ];
    const execute = vi.fn(async (query: SQL) => {
      queries.push(dialect.sqlToQuery(query).sql);
      return { rows: answers.shift() ?? [] };
    });
    const access = {
      tx: (_a: unknown, _c: unknown, run: (tx: unknown) => unknown) =>
        run({ execute }),
      decideAt: vi.fn(async () => ({ allowed: true })),
      decideEach: vi.fn(
        async () => new Map([[5, { allowed: true, obligations: {} }]]),
      ),
    };
    await expect(
      new SubmissionsService(access as never).review(
        { userId: 36 } as never,
        {} as never,
        9,
        { decision: 'APPROVE' },
      ),
    ).rejects.toThrow('not a reviewer');
    expect(queries[3]).toContain('pg_advisory_xact_lock');
    expect(queries[4]).toContain('scheme_reviewers');
  });
});

/** A database answering each statement in turn, keeping the SQL; gis_file.VIEW answers with `view` for every file. */
function scripted(
  answers: object[][],
  view: { allowed: boolean; obligations?: object },
  approver = true,
) {
  const queries: string[] = [];
  const params: unknown[][] = [];
  const execute = vi.fn(async (query: SQL) => {
    const { sql: text, params: values } = dialect.sqlToQuery(query);
    queries.push(text);
    params.push(values);
    return { rows: answers.shift() ?? [] };
  });
  const access = {
    tx: (_a: unknown, _c: unknown, run: (tx: unknown) => unknown) =>
      run({ execute }),
    decideAt: vi.fn(async (_tx: unknown, _c: unknown, permission: string) => ({
      allowed: permission !== 'survey.APPROVE' || approver,
    })),
    decideEach: vi.fn(
      async (_tx: unknown, _c: unknown, _p: string, files: { key: number }[]) =>
        new Map(files.map((file) => [file.key, { obligations: {}, ...view }])),
    ),
    env: () => '{}',
  };
  return {
    queries,
    params,
    tx: { execute },
    service: new SubmissionsService(access as never),
  };
}
const masked = {
  allowed: true,
  obligations: { mask_columns: ['Owner', 'Plot_No'] },
};

describe('SubmissionsService.plot', () => {
  const plot = (view: { allowed: boolean; obligations?: object }) =>
    scripted(
      [
        [
          {
            layerId: 5,
            live: true,
            nodeCd: 30,
            schemeCd: 30,
            datasetName: 'F',
          },
        ],
        [{ layerId: 5, nodeCd: 30, status: 'READY' }],
        [
          {
            found: true,
            values: { Plot_No: '45', plot_no: '45', Owner: 'Ravi', Area: 3 },
            version: 2,
          },
        ],
        [],
        [
          {
            event: 'SUBMITTED',
            detail: { kind: 'SPLIT', plotNo: '45', parts: ['45.1'] },
          },
        ],
        [
          {
            subPlotOf: { featureId: 1, plotNo: '44' },
            dividedInto: [{ parts: [{ featureId: 2, plotNo: '45.1' }] }],
            joinedFrom: { plots: [{ featureId: 3, plotNo: '43' }] },
            joinedInto: null,
          },
        ],
        [{ names: ['Plot_No', 'Owner', 'Area'] }],
      ],
      view,
    ).service.plot({ userId: 36 } as never, {} as never, 5, 7);

  it('is not found when the caller may not see the file on the map', async () => {
    await expect(plot({ allowed: false })).rejects.toThrow('Plot not found');
  });

  it('calls a plot only changed on the web map (approved, never surveyed with a location) not surveyed yet', async () => {
    const run = scripted(
      [
        [
          {
            layerId: 5,
            live: true,
            nodeCd: 30,
            schemeCd: 30,
            datasetName: 'F',
          },
        ],
        [{ layerId: 5, nodeCd: 30, status: 'READY' }],
      ],
      { allowed: true },
    );
    await run.service
      .plot({ userId: 36 } as never, {} as never, 5, 7)
      .catch(() => undefined);
    expect(
      run.queries.find((query) => query.includes('AS "nextVisitNo"')),
    ).toContain(
      "CASE WHEN s.status = 'APPROVED' AND s.last_surveyed_id IS NULL THEN 'PENDING'",
    );
  });

  it('leaves out the hidden columns and every plot number when the number is hidden', async () => {
    const answer = (await plot(masked)) as Record<string, any>;
    expect(answer['values']).toEqual({ Area: 3 });
    expect(answer['history'][0].detail).toEqual({ kind: 'SPLIT' });
    expect(answer['lineage'].subPlotOf.plotNo).toBeNull();
    expect(answer['lineage'].dividedInto[0].parts[0]).toEqual({
      featureId: 2,
      plotNo: null,
    });
    expect(answer['lineage'].joinedFrom.plots[0]).toEqual({
      featureId: 3,
      plotNo: null,
    });
  });

  it('shows everything when nothing is hidden', async () => {
    const answer = (await plot({ allowed: true })) as Record<string, any>;
    expect(answer['values']['Plot_No']).toBe('45');
    expect(answer['lineage'].subPlotOf.plotNo).toBe('44');
    expect(answer['history'][0].detail.plotNo).toBe('45');
  });
});

describe('SubmissionsService.detail', () => {
  const detail = (approver: boolean) =>
    scripted(
      [
        [
          {
            id: 9,
            layerId: 5,
            featureId: null,
            userId: 36,
            nodeCd: 30,
            plotNo: '45',
            kind: 'SPLIT',
            changes: {},
            formFields: [],
            parts: [{ no: '45.1', areaSqM: 4 }],
            joined: [{ featureId: 3, plotNo: '43' }],
          },
        ],
        [{ layerId: 5, nodeCd: 30, status: 'READY' }],
        [],
        [],
        [{ names: null }],
      ],
      masked,
      approver,
    );

  it("hides the parts' and joined plots' numbers when the plot number is hidden", async () => {
    const answer = (await detail(true).service.detail(
      { userId: 36 } as never,
      {} as never,
      9,
    )) as Record<string, any>;
    expect(answer['plotNo']).toBeNull();
    expect(answer['parts']).toEqual([{ no: null, areaSqM: 4 }]);
    expect(answer['joined']).toEqual([{ featureId: 3, plotNo: null }]);
  });

  it("shows a surveyor only the history of her own surveys, and an approver everyone's", async () => {
    for (const approver of [false, true]) {
      const { service, queries, params } = detail(approver);
      await service.detail({ userId: 36 } as never, {} as never, 9);
      const history = queries.findIndex((query) =>
        query.includes('FROM survey.log'),
      );
      expect(queries[history]).toMatch(
        /AND \(\$\d+ OR l\.submission_id IN \(SELECT x\.submission_id FROM survey\.submissions x WHERE x\.user_id = \$\d+\)\)/,
      );
      expect(params[history]).toEqual([9, approver, 36]);
    }
  });
});

describe('SubmissionsService.list', () => {
  /** The list over its answers: layers, masks, (the surveys holding the words, when searched), the page, the count. */
  const list = (
    query: object,
    view: { allowed: boolean; obligations?: object } = { allowed: true },
    found?: object[],
  ) => {
    const { service, queries, params } = scripted(
      [
        [{ id: 5 }, { id: 6 }, { id: 8 }],
        [
          { layerId: 5, nodeCd: 30 },
          { layerId: 6, nodeCd: 30 },
          { layerId: 8, nodeCd: 31 },
        ],
        ...(found ? [found] : []),
        [
          { id: 1, layerId: 5, plotNo: '45' },
          { id: 2, layerId: 6, plotNo: '46' },
        ],
        [{ n: 2 }],
      ],
      view,
    );
    return {
      queries,
      params,
      run: () =>
        service.list(
          { userId: 36 } as never,
          {} as never,
          { page: 1, pageSize: 25, ...query } as never,
        ),
    };
  };

  it('offers to review only surveys of schemes the caller is listed for', async () => {
    const { run, queries } = list({ toReview: 'true' });
    await run();
    expect(queries[2]).toMatch(/"canReview"/);
    expect(queries[2].match(/survey\.scheme_reviewers/g)).toHaveLength(2);
  });

  it('shows no plot number of a file that hides it, and searches no hidden value', async () => {
    const { run, queries, params } = list({ q: 'Ravi' }, masked, [
      { id: 1 },
      { id: 2 },
    ]);
    const answer = await run();
    expect(answer.rows.map((row) => row['plotNo'])).toEqual([null, null]);
    expect(queries[2]).toMatch(
      /x\.changes::text ILIKE \$\d+ AND x\.layer_id <> ALL\(/,
    );
    expect(queries[2]).toMatch(
      /x\.layer_id = ANY\(\$\d+::bigint\[\]\) AND x\.plot_no ILIKE/,
    );
    // the page takes the surveys found
    expect(queries[3]).toMatch(/s\.submission_id = ANY\(\$\d+::bigint\[\]\)/);
    expect(params[3]).toContain('{1,2}');
  });

  it('checks words that many surveys hold on the way down the newest, with the same limits on hidden values', async () => {
    const { run, queries } = list(
      { q: 'Talib' },
      masked,
      Array.from({ length: 50_000 }, (_, i) => ({ id: i + 1 })),
    );
    await run();
    expect(queries[3]).not.toMatch(/s\.submission_id = ANY/);
    expect(queries[3]).toMatch(
      /s\.changes::text ILIKE \$\d+ AND s\.layer_id <> ALL\(/,
    );
    expect(queries[3]).toMatch(
      /s\.layer_id = ANY\(\$\d+::bigint\[\]\) AND s\.plot_no ILIKE/,
    );
  });

  it('leaves out the surveys of files the caller may not see on the map', async () => {
    const { run, queries, params } = list({}, { allowed: false });
    await run();
    expect(queries[2]).toMatch(/s\.layer_id <> ALL\(\$\d+::bigint\[\]\)/);
    expect(params[2]).toContain('{5,6,8}');
  });

  it('filters flags with the array containment the flags index serves', async () => {
    const { run, queries } = list({ flag: 'TOO_FAST' });
    await run();
    expect(queries[2]).toContain('s.flags @> ARRAY[');
  });
});

describe('SubmissionsService plot numbers', () => {
  type Numbers = {
    nextSubNumbers: (
      tx: unknown,
      layerId: number,
      featureId: number,
      number: string,
      children: number,
      count: number,
    ) => Promise<string[]>;
  };

  it('numbers sub-plots on from the earlier ones, skipping numbers already used in the file', async () => {
    const { service, tx } = scripted(
      [[{ name: 'Plot_No' }], [{ no: '45.2' }], [{ name: 'Plot_No' }], []],
      { allowed: true },
    );
    await expect(
      (service as never as Numbers).nextSubNumbers(tx, 5, 7, '45', 0, 2),
    ).resolves.toEqual(['45.1', '45.3']);
  });

  it("counts numbers of every survey waiting for review, an edit or a divide too, but not the plot's own edits", async () => {
    const { tx, queries } = scripted([[{ name: 'Plot_No' }], []], {
      allowed: true,
    });
    await usedPlotNumbers(tx as never, 5, [7], ['46']);
    expect(queries[1]).not.toContain("kind IN ('NEW_PLOT', 'MERGE')");
    expect(queries[1]).toMatch(
      /SELECT s\.plot_no AS no WHERE s\.kind <> 'EDIT' OR s\.feature_id <> ALL\(/,
    );
  });

  it("finds plots by number with the expression of the layer's plot number index", async () => {
    const { tx, queries } = scripted([[{ name: 'Plot_No' }], []], {
      allowed: true,
    });
    await usedPlotNumbers(tx as never, 5, [7], ['46']);
    expect(queries[1]).toMatch(
      /lower\(btrim\(f\.properties ->> \$\d+::text\)\) = ANY\(ARRAY\(SELECT jsonb_array_elements_text/,
    );
  });
});

describe('SubmissionsService.submit', () => {
  const dto = {
    kind: 'EDIT',
    clientUuid: '6f1c2a40-1b2c-4d5e-8f90-123456789abc',
    layerId: 72,
    featureId: 20000021,
    baseVersion: 0,
    formVersion: 3,
    values: {},
    photoUuids: [],
    deviceTime: '2026-11-25T10:00:00Z',
    location: { lat: 26.9, lon: 75.8, accuracyM: 5 },
    mapLocation: { lat: 26.9, lon: 75.8 },
    networkType: 'WIFI',
    sentOffline: false,
  };
  const sha = (body: object) => {
    const { networkType: _n, sentOffline: _o, ...sent } = body as typeof dto;
    return createHash('sha256').update(JSON.stringify(sent)).digest('hex');
  };
  const resend = (stored: string, body: object) =>
    scripted(
      [
        [],
        [{ id: 11, userId: 38, status: 'SUBMITTED', flags: [], sha: stored }],
      ],
      { allowed: true },
    ).service.submit({ userId: 38 } as never, {} as never, body as never);

  it('answers a resend of the same survey with the first result, however it travelled', async () => {
    await expect(
      resend(sha(dto), { ...dto, networkType: '4G', sentOffline: true }),
    ).resolves.toMatchObject({ id: 11, duplicate: true });
  });

  it("holds a survey of an older form version to the current published form's distance and accuracy limits", async () => {
    // the resend lock, no earlier survey, the place, the file (for hidden columns), the scheme lock, then the form (none)
    const { service, queries, params } = scripted(
      [
        [],
        [],
        [{ layerId: 72, live: true, nodeCd: 30, schemeCd: 30 }],
        [{ layerId: 72, nodeCd: 30 }],
        [],
        [],
      ],
      { allowed: true },
    );
    await expect(
      service.submit({ userId: 38 } as never, {} as never, dto as never),
    ).rejects.toThrow('This scheme survey form version was never published');
    expect(queries[5]).toMatch(
      /cur\.max_distance_m::int AS "maxDistanceM", cur\.max_accuracy_m AS "maxAccuracyM"/,
    );
    expect(queries[5]).toMatch(
      /CROSS JOIN \(SELECT max_distance_m, max_accuracy_m FROM survey\.forms WHERE survey_type = \$1 AND status = 'PUBLISHED'\) cur/,
    );
    // A scheme's file is surveyed with the scheme form: the version and the limits are both read from it.
    expect(queries[5]).toMatch(/WHERE f\.survey_type = \$2/);
    expect(params[5]!.slice(0, 3)).toEqual(['SCHEME', 'SCHEME', 3]);
  });

  it("checks a survey of a village's own file against the village form", async () => {
    // as above, plus the village's schemes (surveyedIn) before the form
    const { service, queries, params } = scripted(
      [
        [],
        [],
        [{ layerId: 90, live: true, nodeCd: -36, schemeCd: -36 }],
        [{ layerId: 90, nodeCd: -36 }],
        [],
        [],
        [],
      ],
      { allowed: true },
    );
    await expect(
      service.submit(
        { userId: 38 } as never,
        {} as never,
        { ...dto, layerId: 90 } as never,
      ),
    ).rejects.toThrow('This village survey form version was never published');
    expect(queries[6]).toMatch(/FROM survey\.forms f/);
    expect(params[6]!.slice(0, 3)).toEqual(['VILLAGE', 'VILLAGE', 3]);
  });

  it('answers a resend of a survey stored before the hash left out how it travelled (hashed whole)', async () => {
    const whole = createHash('sha256')
      .update(JSON.stringify(dto))
      .digest('hex');
    await expect(resend(whole, dto)).resolves.toMatchObject({
      id: 11,
      duplicate: true,
    });
  });

  it('refuses a survey id used before for a different survey', async () => {
    await expect(
      resend(sha(dto), { ...dto, values: { owner: 'Ravi' } }),
    ).rejects.toThrow('already used for a different survey');
  });
});
