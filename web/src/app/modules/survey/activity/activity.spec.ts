import { Activity, dayValue } from './activity';
import { mount } from '../testing';

/** No surveyor-day in the period. */
const EMPTY = { rows: [], total: 0, page: 1, pageSize: 25 };

describe('Surveyor activity page', () => {
  it('shows the last 7 days by default, one row per surveyor and day', async () => {
    const { http, el, settle } = mount(Activity);
    const req = http.expectOne((r) => r.url === '/api/v1/survey/reports/activity');
    const days =
      (Date.parse(req.request.params.get('to')!) - Date.parse(req.request.params.get('from')!)) /
      86_400_000;
    expect(Math.round(days)).toBe(7);
    expect([req.request.params.get('page'), req.request.params.get('pageSize')]).toEqual([
      '1',
      '25',
    ]);
    req.flush({
      page: 1,
      pageSize: 25,
      total: 1,
      rows: [
        {
          userId: 38,
          surveyor: 'Talib',
          day: '2026-11-19',
          firstSignIn: '2026-11-19T04:28:00Z',
          signIns: 2,
          lastSeen: '2026-11-19T12:00:00Z',
          sent: 41,
          flagged: 3,
          approved: 30,
          refused: 2,
        },
      ],
    });
    await settle();
    const text = el.textContent!;
    expect(text).toContain('Talib');
    expect(text).toContain('41');
  });

  it('asks again for the chosen period, and says when nothing was sent', async () => {
    const { http, el, settle, type } = mount(Activity);
    http.expectOne((r) => r.url === '/api/v1/survey/reports/activity').flush(EMPTY);
    await settle();
    expect(el.textContent).toContain('No survey was sent in this period.');
    type('#activity-from', '2026-11-01', 'change');
    const req = http.expectOne((r) => r.url === '/api/v1/survey/reports/activity');
    expect(new Date(req.request.params.get('from')!).getDate()).toBe(1);
    req.flush(EMPTY);
  });

  it('searches surveyors by name on the server once typing pauses, from the first page', async () => {
    const { http, el, settle, type } = mount(Activity);
    http.expectOne((r) => r.url === '/api/v1/survey/reports/activity').flush(EMPTY);
    await settle();
    type('#activity-search', 'tal');
    type('#activity-search', 'talib');
    http.expectNone((r) => r.url === '/api/v1/survey/reports/activity');
    await new Promise((resolve) => setTimeout(resolve, 300));
    const req = http.expectOne((r) => r.url === '/api/v1/survey/reports/activity');
    expect([req.request.params.get('q'), req.request.params.get('page')]).toEqual(['talib', '1']);
    req.flush(EMPTY);
    await settle();
    expect(el.textContent).toContain('No survey was sent in this period.');
  });

  it("names a day by the browser's own calendar, also just after local midnight", () => {
    expect(dayValue(new Date(2026, 10, 20, 0, 30))).toBe('2026-11-20');
    expect(dayValue(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });
});
