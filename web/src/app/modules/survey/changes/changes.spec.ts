import { vi } from 'vitest';
import { AuthService } from '../../../core/services/auth.service';
import { Changes } from './changes';
import { mount } from '../testing';

const API = '/api/v1/survey/reports/changes';
const ROW = {
  submissionId: 5,
  layerId: 68,
  featureId: 1,
  fileName: 'schools',
  zoneName: 'Pda Zone 1',
  schemeName: 'Yojana 1 (Z1)',
  field: 'school',
  label: 'School name',
  old: 'Govt School 1',
  new: 'Govt School One',
  surveyor: 'Talib',
  receivedAt: '2026-11-19T10:00:00Z',
  lat: 27.037,
  lon: 80.8956,
  mapLat: 27.0369,
  mapLon: 80.8956,
  distanceM: 11,
  channel: 'MOBILE',
  photos: 1,
  flags: [],
  status: 'APPROVED',
  reviewer: 'Arun',
};

describe('Change report page', () => {
  function open(canExport: boolean) {
    return mount(Changes, [
      {
        provide: AuthService,
        useValue: { can: (p: string) => canExport && p === 'survey.EXPORT' },
      },
    ]);
  }

  it('lists every changed field with before, after, who and where', async () => {
    const { http, el, settle } = open(false);
    http.expectOne((r) => r.url === API).flush({ rows: [ROW], total: 1, page: 1, pageSize: 100 });
    await settle();
    const text = el.textContent!;
    expect(text).toContain('School name');
    expect(text).toContain('Govt School One');
    expect(text).toContain('11 m from the plot');
    expect(text).not.toContain('Download CSV');
  });

  it('filters by dates as whole days and downloads the CSV for those who may export', async () => {
    const { http, settle, type, button } = open(true);
    http.expectOne((r) => r.url === API).flush({ rows: [], total: 0, page: 1, pageSize: 100 });
    await settle();
    type('#changes-from', '2026-11-01', 'change');
    const req = http.expectOne((r) => r.url === API);
    expect(new Date(req.request.params.get('from')!).getDate()).toBe(1);
    req.flush({ rows: [], total: 0, page: 1, pageSize: 100 });
    await settle();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:csv');
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    button('Download CSV').click();
    const csv = http.expectOne((r) => r.url === `${API}.csv`);
    expect(csv.request.params.get('from')).toBe(req.request.params.get('from'));
    csv.flush(new Blob(['a']));
    await settle();
    expect(click).toHaveBeenCalled();
  });

  it('pages on the server with a page size, and searches there once typing pauses', async () => {
    const { http, el, settle, type, choose, button } = mount(Changes);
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
    type('#changes-search', 'ta');
    type('#changes-search', 'talib');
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
