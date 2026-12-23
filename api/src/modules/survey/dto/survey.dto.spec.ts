import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  ChangesQueryDto,
  CutDto,
  FormDraftDto,
  FormTypeQueryDto,
  PlotShapeDto,
  ReviewerBulkDto,
  ReviewerSchemesQueryDto,
  SubmitSurveyDto,
} from './survey.dto.js';

/** The same pipe settings as main.ts: an unknown query parameter is refused. */
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});
const read = (query: object) =>
  pipe.transform(query, { type: 'query', metatype: ChangesQueryDto });
/** What the caller is told when the pipe refuses. */
const refusal = (query: object) =>
  read(query).then(
    () => null,
    (error: { getResponse(): { message: string[] } }) =>
      error.getResponse().message,
  );

describe('ChangesQueryDto', () => {
  it('takes the submission filters together with one field', async () => {
    const query = await read({
      status: 'APPROVED',
      field: 'owner_name',
      page: '2',
    });
    expect(query).toMatchObject({
      status: 'APPROVED',
      field: 'owner_name',
      page: 2,
      pageSize: 50,
    });
  });

  it('refuses a field that is not a form key', async () => {
    expect(await refusal({ field: 'Owner Name' })).toEqual(['Unknown field']);
  });

  it('still refuses a parameter it does not know', async () => {
    expect(await refusal({ colour: 'red' })).toEqual([
      'property colour should not exist',
    ]);
  });
});

describe('SubmitSurveyDto', () => {
  const body = (extra: object = {}) => ({
    clientUuid: '6f1c2a40-1b2c-4d5e-8f90-123456789abc',
    kind: 'EDIT',
    layerId: 72,
    featureId: 20000021,
    formVersion: 1,
    baseVersion: 0,
    values: {},
    deviceTime: '2026-11-20T10:00:00Z',
    photoUuids: [],
    mapLocation: { lat: 25.43, lon: 81.79 },
    location: { lat: 25.43, lon: 81.79, accuracyM: 6 },
    ...extra,
  });
  const submit = (value: object) =>
    pipe.transform(value, { type: 'body', metatype: SubmitSurveyDto }).then(
      () => null,
      (error: { getResponse(): { message: string[] } }) =>
        error.getResponse().message,
    );

  it('takes a survey with the plot and both positions', async () => {
    expect(await submit(body())).toBeNull();
  });

  it('refuses a survey without the phone position or the map point', async () => {
    const { location: _l, ...noLocation } = body();
    const { mapLocation: _m, ...noPoint } = body();
    expect(await submit(noLocation)).toContain(
      'location is required: a survey is never sent without location',
    );
    expect(await submit(noPoint)).toContain('mapLocation is required');
    expect(
      await submit(body({ location: { lat: 25.43, lon: 81.79 } })),
    ).not.toBeNull();
  });

  it('no longer takes the person met or a visit number from the phone', async () => {
    expect(await submit(body({ respondentName: 'Ram' }))).toEqual([
      'property respondentName should not exist',
    ]);
    expect(await submit(body({ visitNo: 2 }))).toEqual([
      'property visitNo should not exist',
    ]);
  });

  it('takes the visit result an app build from before migration 90 still sends, and nothing else in its place', async () => {
    expect(await submit(body({ outcome: 'SURVEYED' }))).toBeNull();
    expect(await submit(body({ outcome: 'LOCKED' }))).toBeNull();
    expect(await submit(body({ outcome: 'ANYTHING' }))).not.toBeNull();
  });

  it('takes a divide of 2 to 10 parts and a join of up to 9 more plots', async () => {
    const part = { geometry: { type: 'Polygon', coordinates: [] } };
    expect(
      await submit(body({ kind: 'SPLIT', parts: [part, part], keepPart: 0 })),
    ).toBeNull();
    expect(
      await submit(body({ kind: 'SPLIT', parts: [part], keepPart: 0 })),
    ).not.toBeNull();
    expect(
      await submit(
        body({ kind: 'SPLIT', parts: Array(11).fill(part), keepPart: 0 }),
      ),
    ).not.toBeNull();
    expect(
      await submit(
        body({ kind: 'MERGE', joinWith: [20000031], plotNo: '48-49' }),
      ),
    ).toBeNull();
    expect(
      await submit(
        body({ kind: 'MERGE', joinWith: Array(10).fill(1), plotNo: 'x' }),
      ),
    ).not.toBeNull();
  });

  it('trims a typed plot number and refuses one of only spaces', async () => {
    const read = (plotNo: string) =>
      pipe.transform(body({ kind: 'NEW_PLOT', featureId: undefined, plotNo }), {
        type: 'body',
        metatype: SubmitSurveyDto,
      });
    expect(await read('  48-49 ')).toMatchObject({ plotNo: '48-49' });
    expect(
      await submit(
        body({ kind: 'NEW_PLOT', featureId: undefined, plotNo: '   ' }),
      ),
    ).toEqual(['plotNo should not be empty']);
  });
});

describe('PlotShapeDto (a change on the web map)', () => {
  const check = (
    value: object,
    metatype: typeof PlotShapeDto | typeof CutDto = PlotShapeDto,
  ) =>
    pipe.transform(value, { type: 'body', metatype }).then(
      () => null,
      (error: { getResponse(): { message: string[] } }) =>
        error.getResponse().message,
    );
  const change = {
    clientUuid: '6f1c2a40-1b2c-4d5e-8f90-123456789abc',
    kind: 'NEW_PLOT',
    layerId: 72,
    plotNo: '45',
    baseVersion: 0,
    geometry: { type: 'Polygon', coordinates: [] },
  };

  it('takes the shapes alone', async () => {
    expect(await check(change)).toBeNull();
  });

  it('refuses what only a survey from the app carries (answers, photos, phone location)', async () => {
    expect(
      await check({
        ...change,
        values: {},
        photoUuids: [],
        location: { lat: 25.4, lon: 81.8, accuracyM: 5 },
      }),
    ).toEqual([
      'property values should not exist',
      'property photoUuids should not exist',
      'property location should not exist',
    ]);
  });

  it('a divide: each part may carry its typed number (trimmed) and its answers', async () => {
    const divide = {
      ...change,
      kind: 'SPLIT',
      featureId: 3,
      plotNo: undefined,
      geometry: undefined,
      keepPart: 0,
    };
    const part = (extra: object) => ({
      geometry: { type: 'Polygon', coordinates: [] },
      ...extra,
    });
    const dto = await pipe.transform(
      {
        ...divide,
        parts: [
          part({ plotNo: ' 45 ', values: { village_na: 'A' } }),
          part({ plotNo: '45A', values: {} }),
        ],
      },
      { type: 'body', metatype: PlotShapeDto },
    );
    expect(dto.parts.map((one: { plotNo: string }) => one.plotNo)).toEqual([
      '45',
      '45A',
    ]);
    expect(
      await check({ ...divide, parts: [part({ plotNo: '  ' }), part({})] }),
    ).toEqual(['parts.0.plotNo should not be empty']);
    expect(
      await check({ ...divide, parts: [part({ values: 'x' }), part({})] }),
    ).toEqual(['parts.0.values must be an object']);
  });

  it('cut: one to nine lines', async () => {
    const line = { geometry: { type: 'LineString', coordinates: [] } };
    expect(
      await check({ layerId: 72, featureId: 3, lines: [line] }, CutDto),
    ).toBeNull();
    expect(
      await check({ layerId: 72, featureId: 3, lines: [] }, CutDto),
    ).toEqual(['lines must contain at least 1 elements']);
    expect(
      await check(
        { layerId: 72, featureId: 3, lines: Array(10).fill(line) },
        CutDto,
      ),
    ).toEqual(['lines must contain no more than 9 elements']);
  });
});

describe('FormDraftDto', () => {
  const draft = (limits: object) =>
    pipe
      .transform(
        { name: 'Plot survey', fields: [], ...limits },
        { type: 'body', metatype: FormDraftDto },
      )
      .then(
        () => null,
        (error: { getResponse(): { message: string[] } }) =>
          error.getResponse().message,
      );

  it('says once, in plain words, what range the distance and GPS limits take', async () => {
    expect(await draft({ maxDistanceM: 186935 })).toBeNull();
    expect(await draft({ maxDistanceM: 4 })).toEqual([
      'The distance limit is a whole number of 5 m or more',
    ]);
    expect(await draft({ maxAccuracyM: 0 })).toEqual([
      'The GPS accuracy limit is a whole number from 1 to 500 m',
    ]);
    expect(await draft({ maxDistanceM: 5, maxAccuracyM: 500 })).toBeNull();
  });
});

describe('ReviewerSchemesQueryDto', () => {
  const schemes = (query: object) =>
    pipe.transform(query, { type: 'query', metatype: ReviewerSchemesQueryDto });
  const refused = (query: object) =>
    schemes(query).then(
      () => null,
      (error: { getResponse(): { message: string[] } }) =>
        error.getResponse().message,
    );

  it('takes the table filters and pages 25 at a time by default', async () => {
    expect(
      await schemes({
        q: 'ambedkar',
        zoneCd: '14',
        mode: 'on',
        reviewers: 'none',
        attention: 'modeOnNoReviewer',
      }),
    ).toMatchObject({
      q: 'ambedkar',
      zoneCd: 14,
      mode: 'on',
      reviewers: 'none',
      attention: 'modeOnNoReviewer',
      page: 1,
      pageSize: 25,
    });
  });

  it('refuses a page bigger than 100, an unknown mode and a parameter it does not know', async () => {
    expect(await refused({ pageSize: '500' })).toEqual([
      'pageSize must not be greater than 100',
    ]);
    expect((await refused({ mode: 'maybe' }))?.[0]).toContain(
      'mode must be one of',
    );
    expect(await refused({ colour: 'red' })).toEqual([
      'property colour should not exist',
    ]);
  });
});

describe('ReviewerBulkDto', () => {
  const bulk = (body: object) =>
    pipe.transform(body, { type: 'body', metatype: ReviewerBulkDto });

  it('takes the ticked schemes or the filters, with a reason', async () => {
    expect(
      await bulk({ userId: 40, reason: 'zone 14', schemeCds: [1, 2] }),
    ).toMatchObject({ schemeCds: [1, 2] });
    expect(
      await bulk({ userId: 40, reason: 'zone 14', filter: { zoneCd: 14 } }),
    ).toMatchObject({ filter: { zoneCd: 14, page: 1 } });
  });

  it('refuses a change without a reason, and an empty list of schemes', async () => {
    await expect(
      bulk({ userId: 40, reason: '', schemeCds: [1] }),
    ).rejects.toBeDefined();
    await expect(
      bulk({ userId: 40, reason: 'x', schemeCds: [] }),
    ).rejects.toBeDefined();
  });
});

describe('FormTypeQueryDto', () => {
  const type = (query: object) =>
    pipe.transform(query, { type: 'query', metatype: FormTypeQueryDto });

  it('is the scheme form when left out (apps from before the two forms) and takes VILLAGE', async () => {
    expect(await type({})).toMatchObject({ type: 'SCHEME' });
    expect(await type({ type: 'VILLAGE' })).toMatchObject({ type: 'VILLAGE' });
  });

  it('refuses any other form type', async () => {
    await expect(type({ type: 'village' })).rejects.toMatchObject({
      response: { message: ['type is SCHEME or VILLAGE'] },
    });
  });
});
