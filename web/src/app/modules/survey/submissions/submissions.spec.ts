import { AuthService } from '../../../core/services/auth.service';
import { Submissions } from './submissions';
import type { SubmissionRow } from '../../../core/services/survey.service';
import { mount } from '../testing';

const API = '/api/v1/survey/submissions';
const as = (canReview: boolean) => [
  { provide: AuthService, useValue: { can: (p: string) => canReview && p === 'survey.APPROVE' } },
];
const row = (values: Partial<SubmissionRow>): SubmissionRow => ({
  id: 5,
  kind: 'EDIT',
  layerId: 68,
  featureId: 1,
  plotNo: null,
  layerName: 'schools',
  fileName: 'schools',
  status: 'SUBMITTED',
  flags: [],
  channel: 'MOBILE',
  receivedAt: '2026-11-19T10:00:00Z',
  userId: 38,
  surveyor: 'Talib',
  schemeCd: 4,
  zoneName: 'Pda Zone 1',
  schemeName: 'Yojana 1 (Z1)',
  surveyType: 'SCHEME',
  villageName: null,
  reviewedAt: null,
  reviewer: null,
  reviewNote: null,
  reviewChannel: null,
  distanceM: 11,
  changed: 3,
  photos: 1,
  resubmitsId: null,
  canReview: true,
  canResubmit: false,
  ...values,
});

describe('Surveys page', () => {
  it('opens on what waits for my review, with plot, surveyor, warnings and a Review button', async () => {
    const { http, el, settle, button } = mount(Submissions, as(true));
    const req = http.expectOne((r) => r.url === API);
    expect(req.request.params.get('toReview')).toBe('true');
    req.flush({
      rows: [
        row({ flags: ['FAR_FROM_FEATURE'], featureId: 20000022, plotNo: '45' }),
        row({
          id: 6,
          kind: 'NEW_PLOT',
          featureId: null,
          plotNo: 'N-7',
          status: 'APPROVED',
          reviewChannel: 'SYSTEM',
          canReview: false,
        }),
        row({ id: 7, kind: 'SPLIT', featureId: 20000020, plotNo: '46' }),
        row({ id: 8, kind: 'MERGE', featureId: 20000028, plotNo: '48-49' }),
      ],
      total: 4,
      page: 1,
      pageSize: 50,
    });
    await settle();
    const text = el.textContent!;
    expect(text).toContain('Plot 45');
    expect(text).not.toContain('20000022');
    expect(text).toContain('New plot N-7');
    expect(text).toContain('Plot 46 split');
    expect(text).toContain('Merged plot 48-49');
    expect(text).toContain('Talib');
    expect(text).toContain('Far from the plot');
    expect(text).toContain('Approved automatically');
    expect(button('Review').getAttribute('href')).toBe('/survey/submissions/5');
    expect(button('Open').getAttribute('href')).toBe('/survey/submissions/6');
  });

  it('asks again from page 1 when a filter changes, and pages through', async () => {
    const { http, settle, choose, button } = mount(Submissions, as(true));
    http.expectOne((r) => r.url === API).flush({ rows: [], total: 120, page: 1, pageSize: 50 });
    await settle();
    choose('#survey-show', 'all');
    let req = http.expectOne((r) => r.url === API);
    expect(req.request.params.get('toReview')).toBeNull();
    req.flush({ rows: [row({})], total: 120, page: 1, pageSize: 50 });
    await settle();
    choose('#survey-status', 'RETURNED');
    req = http.expectOne((r) => r.url === API);
    expect(req.request.params.get('status')).toBe('RETURNED');
    req.flush({ rows: [row({})], total: 120, page: 1, pageSize: 50 });
    await settle();
    button('Next').click();
    req = http.expectOne((r) => r.url === API);
    expect(req.request.params.get('page')).toBe('2');
    req.flush({ rows: [], total: 120, page: 2, pageSize: 50 });
  });

  it('keeps the answer of the newest filter when an older one arrives last', async () => {
    const { http, el, settle, choose } = mount(Submissions, as(true));
    const first = http.expectOne((r) => r.url === API);
    choose('#survey-show', 'all');
    http
      .expectOne((r) => r.url === API && r.params.get('toReview') === null)
      .flush({ rows: [row({ plotNo: 'NEW-1' })], total: 1, page: 1, pageSize: 50 });
    await settle();
    first.flush({ rows: [row({ plotNo: 'OLD-1' })], total: 1, page: 1, pageSize: 50 });
    await settle();
    expect(el.textContent).toContain('NEW-1');
    expect(el.textContent).not.toContain('OLD-1');
  });

  it('a status other than waiting leaves "Waiting for my review" for all surveys, and back clears the status', async () => {
    const { http, el, settle, choose } = mount(Submissions, as(true));
    http.expectOne((r) => r.url === API).flush({ rows: [], total: 0, page: 1, pageSize: 50 });
    await settle();
    choose('#survey-status', 'RETURNED');
    let req = http.expectOne((r) => r.url === API);
    expect(req.request.params.get('status')).toBe('RETURNED');
    expect(req.request.params.get('toReview')).toBeNull();
    expect(el.querySelector<HTMLSelectElement>('#survey-show')!.value).toBe('all');
    req.flush({ rows: [row({ status: 'RETURNED' })], total: 1, page: 1, pageSize: 50 });
    await settle();
    choose('#survey-show', 'review');
    req = http.expectOne((r) => r.url === API);
    expect(req.request.params.get('toReview')).toBe('true');
    expect(req.request.params.get('status')).toBeNull();
    expect(el.querySelector<HTMLSelectElement>('#survey-status')!.value).toBe('');
    req.flush({ rows: [], total: 0, page: 1, pageSize: 50 });
  });

  it('opens a surveyor (no review right) on their own surveys, without the review choice', async () => {
    const { http, el } = mount(Submissions, as(false));
    const req = http.expectOne((r) => r.url === API);
    expect(req.request.params.get('mine')).toBe('true');
    expect(req.request.params.has('toReview')).toBe(false);
    req.flush({ rows: [], total: 0, page: 1, pageSize: 50 });
    const options = [...el.querySelectorAll<HTMLOptionElement>('#survey-show option')].map(
      (o) => o.value,
    );
    expect(options).toEqual(['all', 'mine']);
  });

  it('says when nothing matches and shows a refusal', async () => {
    const { http, el, settle } = mount(Submissions, as(true));
    http
      .expectOne((r) => r.url === API)
      .flush(
        { message: 'Your role does not allow this here' },
        { status: 403, statusText: 'Forbidden' },
      );
    await settle();
    expect(el.querySelector('[role=alert]')!.textContent).toContain(
      'Your role does not allow this here',
    );
    expect(el.textContent).toContain('No survey matches.');
  });

  it('pages on the server with a page size, and searches there once typing pauses', async () => {
    const { http, el, settle, type, choose, button } = mount(Submissions, as(true));
    const first = http.expectOne((r) => r.url === API);
    expect([first.request.params.get('page'), first.request.params.get('pageSize')]).toEqual([
      '1',
      '25',
    ]);
    first.flush({ rows: [row({})], total: 60, page: 1, pageSize: 25 });
    await settle();
    expect(el.textContent).toContain('1–25 of 60');
    button('3').click();
    const third = http.expectOne((r) => r.url === API);
    expect(third.request.params.get('page')).toBe('3');
    third.flush({ rows: [row({})], total: 60, page: 3, pageSize: 25 });
    await settle();
    expect(el.textContent).toContain('51–60 of 60');
    choose('nav select', '50');
    const bigger = http.expectOne((r) => r.url === API);
    expect([bigger.request.params.get('page'), bigger.request.params.get('pageSize')]).toEqual([
      '1',
      '50',
    ]);
    bigger.flush({ rows: [row({})], total: 60, page: 1, pageSize: 50 });
    await settle();
    type('#survey-search', 'ta');
    type('#survey-search', 'talib');
    http.expectNone((r) => r.url === API);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const searched = http.expectOne((r) => r.url === API);
    expect([searched.request.params.get('q'), searched.request.params.get('page')]).toEqual([
      'talib',
      '1',
    ]);
    searched.flush({ rows: [], total: 0, page: 1, pageSize: 50 });
    await settle();
    expect(el.querySelector('nav')).toBeNull();
  });

  it("names each row's place, a scheme (zone) or a village (its scheme and zone), and filters by survey type", async () => {
    const { http, el, settle, choose } = mount(Submissions, as(true));
    http
      .expectOne((r) => r.url === API)
      .flush({
        rows: [
          row({}),
          row({
            id: 9,
            schemeCd: -35,
            surveyType: 'VILLAGE',
            zoneName: 'Zone 17',
            schemeName: 'Vetican',
            villageName: 'vetican v1',
          }),
          row({
            id: 10,
            schemeCd: -21,
            surveyType: 'VILLAGE',
            zoneName: null,
            schemeName: null,
            villageName: 'NAINI',
          }),
        ],
        total: 3,
        page: 1,
        pageSize: 50,
      });
    await settle();
    const cells = [...el.querySelectorAll('tbody tr')].map((tr) =>
      tr.children[2]!.textContent!.replace(/\s+/g, ' ').trim(),
    );
    expect(cells).toEqual([
      'Scheme Yojana 1 (Z1) Pda Zone 1',
      'Village vetican v1 Vetican (Zone 17)',
      'Village NAINI Scheme not known',
    ]);
    choose('#survey-kind', 'village');
    const req = http.expectOne((r) => r.url === API);
    expect(req.request.params.get('kind')).toBe('village');
    req.flush({ rows: [], total: 0, page: 1, pageSize: 50 });
    await settle();
    choose('#survey-kind', '');
    expect(http.expectOne((r) => r.url === API).request.params.has('kind')).toBe(false);
  });
});
