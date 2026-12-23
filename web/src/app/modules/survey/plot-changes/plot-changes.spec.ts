import { vi } from 'vitest';
import { AuthService } from '../../../core/services/auth.service';
import { PlotChanges } from './plot-changes';
import { mount } from '../testing';

const API = '/api/v1/survey/reports/plot-changes';
const row = (values: object) => ({
  submissionId: 7,
  change: 'SPLIT',
  layerId: 72,
  featureId: 20000020,
  fileName: 'Kasari Masari Layout',
  zoneName: 'Pda Zone 1',
  schemeName: 'Yojana 2 (Z1)',
  village: 'Kasari Masari',
  before: ['46'],
  after: ['46', '46.1'],
  areaBefore: 338.8,
  areasAfter: [167.5, 171.3],
  surveyor: 'Talib',
  receivedAt: '2026-11-20T10:00:00Z',
  status: 'APPROVED',
  reviewer: 'Shani',
  reviewedAt: '2026-11-20T10:05:00Z',
  ...values,
});

describe('Plot changes page', () => {
  const open = (canExport: boolean) =>
    mount(PlotChanges, [
      {
        provide: AuthService,
        useValue: { can: (p: string) => canExport && p === 'survey.EXPORT' },
      },
    ]);

  it('lists divided, joined and new plots with numbers and areas before and after', async () => {
    const { http, el, settle } = open(false);
    http
      .expectOne((r) => r.url === API)
      .flush({
        rows: [
          row({}),
          row({
            submissionId: 8,
            change: 'MERGE',
            before: ['48', '49'],
            after: ['48-49'],
            areaBefore: 442,
            areasAfter: [442],
          }),
          row({
            submissionId: 9,
            change: 'NEW_OUTSIDE',
            before: [],
            after: ['ZZ-OUT-1'],
            areaBefore: null,
            areasAfter: [440.5],
          }),
        ],
        total: 3,
        page: 1,
        pageSize: 100,
      });
    await settle();
    const text = el.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('Split');
    expect(text).toContain('46 → 46, 46.1');
    expect(text).toContain('167.5 + 171.3');
    expect(text).toContain('48, 49 → 48-49');
    expect(text).toContain('New plot outside the files');
    expect(text).not.toContain('Download CSV');
    expect(el.querySelector('a[href="/survey/submissions/8"]')).not.toBeNull();
  });

  it('filters by kind of change and downloads the CSV for those who may export', async () => {
    const { http, settle, choose, button } = open(true);
    http.expectOne((r) => r.url === API).flush({ rows: [], total: 0, page: 1, pageSize: 100 });
    await settle();
    choose('#plot-change', 'MERGE');
    const req = http.expectOne((r) => r.url === API);
    expect(req.request.params.get('change')).toBe('MERGE');
    req.flush({ rows: [], total: 0, page: 1, pageSize: 100 });
    await settle();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:csv');
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    button('Download CSV').click();
    const csv = http.expectOne((r) => r.url === `${API}.csv`);
    expect(csv.request.params.get('change')).toBe('MERGE');
    csv.flush(new Blob(['a']));
    await settle();
    expect(click).toHaveBeenCalled();
  });

  it('pages on the server with a page size, and searches there once typing pauses', async () => {
    const { http, el, settle, type, choose, button } = mount(PlotChanges);
    const first = http.expectOne((r) => r.url === API);
    expect([first.request.params.get('page'), first.request.params.get('pageSize')]).toEqual([
      '1',
      '25',
    ]);
    first.flush({ rows: [], total: 60, page: 1, pageSize: 25 });
    await settle();
    expect(el.textContent).toContain('1–25 of 60');
    button('3').click();
    const third = http.expectOne((r) => r.url === API);
    expect(third.request.params.get('page')).toBe('3');
    third.flush({ rows: [], total: 60, page: 3, pageSize: 25 });
    await settle();
    expect(el.textContent).toContain('51–60 of 60');
    choose('nav select', '50');
    const bigger = http.expectOne((r) => r.url === API);
    expect([bigger.request.params.get('page'), bigger.request.params.get('pageSize')]).toEqual([
      '1',
      '50',
    ]);
    bigger.flush({ rows: [], total: 60, page: 1, pageSize: 50 });
    await settle();
    type('#plot-changes-search', 'ta');
    type('#plot-changes-search', 'talib');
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
});
