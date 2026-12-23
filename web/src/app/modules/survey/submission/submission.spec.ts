import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { vi } from 'vitest';
import { Submission } from './submission';
import type { SubmissionDetail } from '../../../core/services/survey.service';
import { mount } from '../testing';

const detail = (values: Partial<SubmissionDetail> = {}): SubmissionDetail => ({
  id: 5,
  kind: 'EDIT',
  layerId: 68,
  featureId: 1,
  plotNo: null,
  layerName: 'schools',
  fileName: 'schools',
  formVersion: 1,
  formFields: [],
  baseVersion: 0,
  resubmitsId: null,
  resubmittedAs: null,
  zoneName: 'Pda Zone 1',
  schemeName: 'Yojana 1 (Z1)',
  schemeCd: 4,
  parentSchemeCd: null,
  surveyType: 'SCHEME',
  villageName: null,
  visitNo: 1,
  remarks: 'Gate locked',
  parts: null,
  joined: null,
  changes: {
    school: {
      label: 'School name',
      property: 'SCHOOL',
      source: 'FILE',
      old: 'Govt School 1',
      new: 'Govt School One',
      changed: true,
    },
    level: {
      label: 'Level',
      property: 'LEVEL',
      source: 'FILE',
      old: 'Primary',
      new: 'Primary',
      changed: false,
    },
  },
  oldGeometry: null,
  newGeometry: null,
  oldAreaSqM: null,
  newAreaSqM: null,
  userId: 38,
  surveyor: 'Talib',
  roleName: 'Surveyor',
  channel: 'MOBILE',
  deviceTime: '2026-11-19T10:00:00Z',
  receivedAt: '2026-11-19T10:00:03Z',
  clockSkewS: 3,
  mapLocation: { lat: 27.0369, lon: 80.8956 },
  location: { lat: 27.037, lon: 80.8956 },
  accuracyM: 6,
  mock: false,
  distanceM: 132,
  inside: false,
  appVersion: '1.9.0',
  networkType: '4G',
  sentOffline: false,
  flags: ['FAR_FROM_FEATURE'],
  status: 'SUBMITTED',
  reviewedAt: null,
  reviewer: null,
  reviewNote: null,
  reviewChannel: null,
  maxDistanceM: 100,
  device: 'Xiaomi Redmi Note 12 · Android 14',
  ip: '10.0.0.5',
  signedInAt: '2026-11-19T09:58:00Z',
  canReview: true,
  reviewers: [],
  photos: [
    {
      id: 9,
      fieldKey: 'front_photo',
      takenAt: null,
      size: 200,
      sha256: 'a'.repeat(64),
      bearing: 45,
      location: null,
    },
  ],
  plotGeometry: { type: 'Point', coordinates: [80.8956, 27.0369] },
  history: [
    {
      id: 1,
      at: '2026-11-19T10:00:03Z',
      event: 'SUBMITTED',
      submissionId: 5,
      who: 'Talib',
      channel: 'MOBILE',
      reason: null,
      detail: {},
    },
  ],
  ...values,
});

describe('Survey page', () => {
  function open() {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:photo');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    return mount(Submission, [
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: '5' })) } },
    ]);
  }

  it('shows what changed before and after, the photo, both locations and the history', async () => {
    const { http, el, settle } = open();
    http.expectOne('/api/v1/survey/submissions/5').flush(detail());
    await settle();
    http.expectOne('/api/v1/survey/photos/9').flush(new Blob(['x']));
    await settle();
    const text = el.textContent!;
    expect(text).toContain('Govt School 1');
    expect(text).toContain('Govt School One');
    expect(text).toContain('Far from the plot');
    expect(text).toContain('132 m from the plot (limit 100 m)');
    expect(text).toContain('27.036900, 80.895600');
    expect(text).not.toContain('Xiaomi Redmi Note 12');
    expect(text).toContain('Gate locked');
    expect(el.querySelector<HTMLImageElement>('figure img')!.src).toBe('blob:photo');
    expect(el.querySelector('app-plot-sketch svg')).not.toBeNull();
  });

  it('shows the surveyed plot on the full map; a new plot not yet on the map has no such link', async () => {
    const { http, el, settle } = open();
    http.expectOne('/api/v1/survey/submissions/5').flush(detail({ layerId: 90, featureId: 346 }));
    await settle();
    const link = [...el.querySelectorAll<HTMLAnchorElement>('a')].find(
      (a) => a.textContent!.trim() === 'Show on map',
    );
    expect(link?.getAttribute('href')).toBe('/map?layer=90&feature=346');
  });

  it('offers no map link for a new plot waiting for review', async () => {
    const { http, el, settle } = open();
    http
      .expectOne('/api/v1/survey/submissions/5')
      .flush(detail({ kind: 'NEW_PLOT', featureId: null }));
    await settle();
    expect([...el.querySelectorAll('a')].some((a) => a.textContent!.trim() === 'Show on map')).toBe(
      false,
    );
  });

  it('lists the answers in the form order and shows a choice by its label', async () => {
    const { http, el, settle } = open();
    http.expectOne('/api/v1/survey/submissions/5').flush(
      detail({
        photos: [],
        formFields: [
          {
            key: 'construction',
            label: 'Construction',
            source: 'NEW',
            type: 'SELECT',
            access: 'EDITABLE',
            required: true,
            options: [{ value: 'pucca', label: 'Pucca', labelHi: 'पक्का' }],
          },
          {
            key: 'school',
            label: 'School name',
            source: 'FILE',
            attribute: 'SCHOOL',
            type: 'TEXT',
            access: 'EDITABLE',
            required: false,
          },
        ],
        changes: {
          school: {
            label: 'School name',
            property: 'SCHOOL',
            source: 'FILE',
            old: 'A',
            new: 'B',
            changed: true,
          },
          construction: {
            label: 'Construction',
            property: 'construction',
            source: 'NEW',
            old: null,
            new: 'pucca',
            changed: true,
          },
        },
      }),
    );
    await settle();
    const rows = [...el.querySelectorAll('tbody tr')].map((row) =>
      row.textContent!.replace(/\s+/g, ' ').trim(),
    );
    expect(rows[0]).toContain('Construction');
    expect(rows[0]).toContain('Pucca');
    expect(rows[0]).not.toContain('pucca');
    expect(rows[1]).toContain('School name');
  });

  it('tells a person who is not a listed reviewer who can decide, and offers no review buttons', async () => {
    const { http, el, settle } = open();
    http
      .expectOne('/api/v1/survey/submissions/5')
      .flush(detail({ photos: [], canReview: false, reviewers: ['Meera Test', 'Ravi Test'] }));
    await settle();
    expect(el.querySelector('#review-note')).toBeNull();
    expect(el.querySelector('[role=note]')!.textContent).toContain(
      'Only the reviewers listed for this scheme can decide this survey: Meera Test, Ravi Test.',
    );
  });

  it('says so when nobody is listed for the scheme', async () => {
    const { http, el, settle } = open();
    http
      .expectOne('/api/v1/survey/submissions/5')
      .flush(detail({ photos: [], canReview: false, reviewers: [] }));
    await settle();
    expect(el.querySelector('[role=note]')!.textContent).toContain(
      'No reviewer is listed for this scheme yet, so nobody can decide this survey.',
    );
  });

  it('needs a reason to return, then sends the decision and shows the result', async () => {
    const { http, el, settle, button, type } = open();
    http.expectOne('/api/v1/survey/submissions/5').flush(detail({ photos: [] }));
    await settle();
    button('Return to surveyor').click();
    await settle();
    expect(el.querySelector('[role=alert]')!.textContent).toContain('Give the reason');
    http.expectNone('/api/v1/survey/submissions/5/review');
    type('#review-note', 'Side photo missing');
    button('Return to surveyor').click();
    const req = http.expectOne('/api/v1/survey/submissions/5/review');
    expect(req.request.body).toEqual({ decision: 'RETURN', note: 'Side photo missing' });
    req.flush({ id: 5, status: 'RETURNED' });
    await settle();
    http.expectOne('/api/v1/survey/submissions/5').flush(
      detail({
        photos: [],
        status: 'RETURNED',
        canReview: false,
        reviewer: 'Arun',
        reviewedAt: '2026-11-19T11:00:00Z',
        reviewChannel: 'WEB',
        reviewNote: 'Side photo missing',
      }),
    );
    await settle();
    expect(el.querySelector('#review-note')).toBeNull();
    expect(el.textContent).toContain('Returned by Arun');
  });

  it('clears the review of one survey while another loads, and drops a late answer and photo of the first', async () => {
    const created = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:photo');
    const params = new BehaviorSubject(convertToParamMap({ id: '5' }));
    const { http, el, settle, button } = mount(Submission, [
      { provide: ActivatedRoute, useValue: { paramMap: params } },
    ]);
    http.expectOne('/api/v1/survey/submissions/5').flush(detail());
    await settle();
    const photo = http.expectOne('/api/v1/survey/photos/9');
    expect(button('Approve')).toBeDefined();
    params.next(convertToParamMap({ id: '6' }));
    await settle();
    expect(button('Approve')).toBeUndefined();
    photo.flush(new Blob(['x']));
    await settle();
    expect(created).not.toHaveBeenCalled();
    http.expectOne('/api/v1/survey/submissions/6').flush(detail({ id: 6, photos: [] }));
    await settle();
    expect(button('Approve')).toBeDefined();
  });

  it('shows a divided plot: its number, the parts with their new numbers and areas, drawn in the sketch', async () => {
    const square = (x: number) => ({
      type: 'Polygon',
      coordinates: [
        [
          [x, 27],
          [x + 0.001, 27],
          [x + 0.001, 27.001],
          [x, 27.001],
          [x, 27],
        ],
      ],
    });
    const { http, el, settle } = open();
    http.expectOne('/api/v1/survey/submissions/5').flush(
      detail({
        kind: 'SPLIT',
        plotNo: '46',
        photos: [],
        oldGeometry: {
          type: 'Polygon',
          coordinates: [
            [
              [80, 27],
              [80.002, 27],
              [80.002, 27.001],
              [80, 27.001],
              [80, 27],
            ],
          ],
        },
        newGeometry: square(80),
        oldAreaSqM: 338.8,
        newAreaSqM: 167.5,
        parts: [
          {
            no: '46.1',
            geometry: square(80.001),
            areaSqM: 171.3,
            changes: {
              village_na: {
                label: 'Village Name',
                property: 'Village_Na',
                source: 'FILE',
                old: 'Chak',
                new: 'Alimabad',
                changed: true,
              },
              khasra_no: {
                label: 'Khasra number',
                property: 'Khasra_No',
                source: 'FILE',
                old: '23',
                new: '23',
                changed: false,
              },
            },
          },
        ],
      }),
    );
    await settle();
    const text = el.textContent!.replace(/\s+/g, ' ');
    expect(el.querySelector('h1')!.textContent).toContain('Plot 46 split');
    expect(text).toContain('46 · 338.8 m²');
    expect(text).toContain('46.1 · 171.3 m²');
    // A new part's own answers: only those that differ from the divided plot's.
    expect(text).toContain('46.1 · 171.3 m² Village Name: Alimabad');
    expect(text).not.toContain('Khasra number:');
    const labels = [...el.querySelectorAll('app-plot-sketch text')].map((label) =>
      label.textContent?.trim(),
    );
    expect(labels).toEqual(['46', '46.1']);
  });

  it('a divide that gave the staying part a new number: titled and struck by the old one, the change listed', async () => {
    const { http, el, settle } = open();
    http.expectOne('/api/v1/survey/submissions/5').flush(
      detail({
        kind: 'SPLIT',
        plotNo: '46A',
        photos: [],
        changes: {
          plot_no: {
            label: 'Plot number',
            property: 'Plot_No',
            source: 'FILE',
            old: '46',
            new: '46A',
            changed: true,
          },
        },
        oldAreaSqM: 338.8,
        newAreaSqM: 167.5,
        parts: [],
      }),
    );
    await settle();
    const text = el.textContent!.replace(/\s+/g, ' ');
    expect(el.querySelector('h1')!.textContent).toContain('Plot 46 split');
    expect(text).toContain('46 · 338.8 m²');
    expect(text).toContain('46A · 167.5 m²');
    expect(text).toContain('Plot number 46 46A');
  });

  it('shows a join: the plots joined and the new plot with its typed number', async () => {
    const { http, el, settle } = open();
    http.expectOne('/api/v1/survey/submissions/5').flush(
      detail({
        kind: 'MERGE',
        plotNo: '48-49',
        photos: [],
        newAreaSqM: 442,
        joined: [
          { featureId: 20000028, plotNo: '48' },
          { featureId: 20000031, plotNo: '49' },
        ],
      }),
    );
    await settle();
    const text = el.textContent!.replace(/\s+/g, ' ');
    expect(el.querySelector('h1')!.textContent).toContain('Plots 48, 49 merged');
    expect(text).toContain('48-49 · 442 m²');
    expect(text).not.toContain('Respondent');
  });

  it('says when a survey was approved automatically', async () => {
    const { http, el, settle } = open();
    http.expectOne('/api/v1/survey/submissions/5').flush(
      detail({
        photos: [],
        status: 'APPROVED',
        canReview: false,
        reviewChannel: 'SYSTEM',
        reviewedAt: '2026-11-19T11:00:00Z',
      }),
    );
    await settle();
    expect(el.textContent).toContain('reviewer mode was off');
  });

  it('shows a change made on the web map as such: no phone, no visit, saved without review', async () => {
    const { http, el, settle } = open();
    http.expectOne('/api/v1/survey/submissions/5').flush(
      detail({
        photos: [],
        status: 'APPROVED',
        canReview: false,
        reviewChannel: 'SYSTEM',
        reviewedAt: '2026-11-19T11:00:00Z',
        channel: 'WEB',
        location: null,
      }),
    );
    await settle();
    const text = el.textContent!;
    expect(text).toContain('Changed on the web map on');
    expect(text).toContain('changed on the map, no GPS');
    for (const gone of ['reviewer mode was off', 'Phone position', 'Phone time', 'Visit no.'])
      expect(text).not.toContain(gone);
  });
});
