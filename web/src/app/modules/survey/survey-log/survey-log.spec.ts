import { SurveyLog } from './survey-log';
import { mount } from '../testing';

const API = '/api/v1/survey/reports/log';
const ROW = {
  id: 7,
  at: '2026-11-19T10:05:00Z',
  event: 'REVIEW_MODE_OFF',
  schemeCd: 4,
  schemeName: 'Yojana 1 (Z1)',
  layerId: null,
  featureId: null,
  submissionId: null,
  formId: null,
  who: 'Shani Gupta',
  role: 'Super administrator',
  channel: 'WEB',
  ip: '10.0.0.5',
  reason: 'Pilot',
  detail: { approved: 2 },
};

describe('Survey log page', () => {
  it('lists events in words, with who, why and the detail on request', async () => {
    const { http, el, settle, button } = mount(SurveyLog);
    http.expectOne((r) => r.url === API).flush({ rows: [ROW], total: 1, page: 1, pageSize: 100 });
    await settle();
    expect(el.textContent).toContain('Reviewer mode off');
    expect(el.textContent).toContain('Shani Gupta');
    expect(el.textContent).toContain('Pilot');
    expect(el.querySelector('pre')).toBeNull();
    button('Show detail').click();
    await settle();
    expect(el.querySelector('pre')!.textContent).toContain('"approved": 2');
  });

  it('filters by event', async () => {
    const { http, settle, choose } = mount(SurveyLog);
    http.expectOne((r) => r.url === API).flush({ rows: [], total: 0, page: 1, pageSize: 100 });
    await settle();
    choose('#log-event', 'SIGNED_IN');
    expect(http.expectOne((r) => r.url === API).request.params.get('event')).toBe('SIGNED_IN');
  });

  it('pages on the server with a page size, and searches there once typing pauses', async () => {
    const { http, el, settle, type, choose, button } = mount(SurveyLog);
    const first = http.expectOne((r) => r.url === API);
    expect([first.request.params.get('page'), first.request.params.get('pageSize')]).toEqual([
      '1',
      '25',
    ]);
    first.flush({ rows: [ROW], total: 60, page: 1, pageSize: 25 });
    await settle();
    expect(el.textContent).toContain('1–25 of 60');
    button('3').click();
    const third = http.expectOne((r) => r.url === API);
    expect(third.request.params.get('page')).toBe('3');
    third.flush({ rows: [ROW], total: 60, page: 3, pageSize: 25 });
    await settle();
    expect(el.textContent).toContain('51–60 of 60');
    choose('nav select', '50');
    const bigger = http.expectOne((r) => r.url === API);
    expect([bigger.request.params.get('page'), bigger.request.params.get('pageSize')]).toEqual([
      '1',
      '50',
    ]);
    bigger.flush({ rows: [ROW], total: 60, page: 1, pageSize: 50 });
    await settle();
    type('#log-search', 'ta');
    type('#log-search', 'talib');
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
