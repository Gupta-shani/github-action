import { vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { SurveyedPlots } from './plots';
import { mount } from '../testing';

const API = '/api/v1/survey/reports/plots';
const place = {
  fileName: 'Sector A',
  zoneName: 'Pda Zone 1',
  schemeName: 'Yojana 2',
  villageName: null,
};
const page = (rows: object[], extra: object = {}) => ({
  rows,
  total: rows.length,
  page: 1,
  pageSize: 100,
  counts: { surveyed: 2, pending: 60008, changed: 3 },
  progress: { surveyed: 40003, total: 100011 },
  kinds: { scheme: 2, village: null },
  villages: [],
  zones: [
    { zoneCd: 20, name: 'Pda Zone 1' },
    { zoneCd: 21, name: 'Pda Zone 2' },
  ],
  schemes: [
    { schemeCd: 30, zoneCd: 20, name: 'Yojana 2' },
    { schemeCd: 31, zoneCd: 21, name: 'Yojana 3' },
  ],
  files: [
    { layerId: 2, schemeCd: 30, name: 'Sector A' },
    { layerId: 3, schemeCd: 31, name: 'Malihabad' },
  ],
  ...extra,
});
const surveyed = (values: object) => ({
  layerId: 2,
  featureId: 1,
  plotNo: '45',
  ...place,
  submissionId: 7,
  visitNo: 2,
  surveyedAt: '20/11/2026 15:40',
  surveyor: 'Talib',
  approvedBy: 'Shani',
  approvedAt: '20/11/2026 16:00',
  newerSurvey: null,
  madeBy: null,
  parentNo: null,
  photos: 3,
  ...values,
});

describe('Surveyed Data page', () => {
  const open = (canExport: boolean) =>
    mount(SurveyedPlots, [
      {
        provide: AuthService,
        useValue: { can: (p: string) => canExport && p === 'survey.EXPORT' },
      },
    ]);

  it('lists surveyed plots with both tab counts, linking to the plot and its survey', async () => {
    const { http, el, settle } = open(false);
    const req = http.expectOne((r) => r.url === API);
    expect(req.request.params.get('tab')).toBe('surveyed');
    req.flush(
      page([
        surveyed({}),
        surveyed({
          featureId: 1000000000701,
          plotNo: '45.1',
          madeBy: 'SPLIT',
          parentNo: '45',
          newerSurvey: 'SUBMITTED',
          approvedBy: null,
        }),
      ]),
    );
    await settle();
    const text = el.textContent!.replace(/\s+/g, ' ');
    const tabs = [...el.querySelectorAll('[role=tab]')].map((tab) =>
      tab.textContent!.replace(/\s+/g, ' ').trim(),
    );
    expect(tabs.slice(0, 2)).toEqual(['Surveyed 2', 'Not surveyed 60,008']);
    expect(text).toContain('40,003 of 100,011 plots surveyed (39%)');
    expect(el.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow')).toBe('39');
    expect(text).toContain('Plot 45');
    expect(text).toContain('Pda Zone 1');
    expect(text).toContain('A newer survey is waiting for review');
    expect(text).toContain('Automatically');
    expect(text).not.toContain('Download CSV');
    expect(el.querySelector('a[href="/survey/plots/2/1"]')).not.toBeNull();
    expect(el.querySelector('a[href="/survey/submissions/7"]')).not.toBeNull();
  });

  it('on a tab switch, shows no rows of the other tab while the new tab loads', async () => {
    const { http, el, settle } = open(false);
    http.expectOne((r) => r.url === API).flush(page([surveyed({})]));
    await settle();
    expect(el.textContent).toContain('Talib');
    el.querySelectorAll<HTMLButtonElement>('[role=tab]')[1]!.click();
    await settle();
    const text = el.querySelector('tbody')!.textContent!;
    expect(text).toContain('Loading…');
    expect(text).not.toContain('Plot 45');
    http.expectOne((r) => r.url === API && r.params.get('tab') === 'pending').flush(page([]));
    await settle();
    expect(el.querySelector('tbody')!.textContent).toContain('Every plot here is surveyed.');
  });

  it('says no plot matches, not that every plot is surveyed, when a search finds none', async () => {
    const { http, el, settle, type } = open(false);
    http.expectOne((r) => r.url === API).flush(page([]));
    await settle();
    el.querySelectorAll<HTMLButtonElement>('[role=tab]')[1]!.click();
    http.expectOne((r) => r.url === API && r.params.get('tab') === 'pending').flush(page([]));
    await settle();
    type('#plots-q', 'ZZ');
    await new Promise((resolve) => setTimeout(resolve, 300));
    http.expectOne((r) => r.url === API && r.params.get('q') === 'ZZ').flush(page([]));
    await settle();
    const text = el.querySelector('tbody')!.textContent!;
    expect(text).toContain('No plot matches.');
    expect(text).not.toContain('Every plot here is surveyed.');
  });

  it('says in plain words how a plot was cut, joined or added, and what became of a joined-away plot', async () => {
    const { http, el, settle } = open(true);
    http
      .expectOne((r) => r.url === API)
      .flush(page([surveyed({ plotNo: '45.1', madeBy: 'SPLIT', parentNo: '45' })]));
    await settle();
    expect(el.querySelector('tbody')!.textContent).toContain('Cut from plot 45');
    el.querySelectorAll<HTMLButtonElement>('[role=tab]')[2]!.click();
    const req = http.expectOne((r) => r.url === API);
    expect(req.request.params.get('tab')).toBe('changed');
    const row = (kind: string, extra: object) => ({
      layerId: 2,
      featureId: 10,
      submissionId: 1,
      kind,
      status: 'APPROVED',
      plotNo: '12',
      ...place,
      joined: null,
      parts: null,
      changedAt: '24/11/2026 15:10',
      changedBy: 'Talib',
      approvedBy: 'Shani',
      ...extra,
    });
    req.flush(
      page(
        [
          row('MERGE', {
            submissionId: 3,
            plotNo: '12 A',
            joined: [
              { plotNo: '12', featureId: 1 },
              { plotNo: null, featureId: 2 },
            ],
          }),
          row('SPLIT', {
            submissionId: 2,
            plotNo: '45',
            parts: ['45.1', '45.2'],
            status: 'SUBMITTED',
          }),
          row('NEW_PLOT', { submissionId: 1, plotNo: '77', featureId: null, status: 'RETURNED' }),
        ],
        { counts: { surveyed: 2, pending: 5, changed: 3 } },
      ),
    );
    await settle();
    const text = el.querySelector('tbody')!.textContent!;
    expect(el.querySelectorAll('tbody tr').length).toBe(3);
    expect(text).toContain('Plots 12, #2 merged into plot 12 A');
    expect(text).toContain('Plot 45 cut. New parts: 45.1, 45.2');
    expect(text).toContain('New plot 77 added');
    expect(text).toContain('Survey waiting for review');
    expect(text).toContain('Returned to the surveyor');
    expect(el.textContent!.replace(/\s+/g, ' ')).toContain('Split, merged or new plots 3');
    expect(el.textContent).not.toContain('Download CSV');
  });

  it('shows plots not surveyed yet and why', async () => {
    const { http, el, settle } = open(false);
    http.expectOne((r) => r.url === API).flush(page([]));
    await settle();
    const tabs = el.querySelectorAll<HTMLButtonElement>('[role=tab]');
    expect(tabs[0]!.getAttribute('aria-selected')).toBe('true');
    tabs[1]!.click();
    const req = http.expectOne((r) => r.url === API);
    expect(req.request.params.get('tab')).toBe('pending');
    req.flush(
      page([
        {
          layerId: 2,
          featureId: 4,
          plotNo: '40',
          ...place,
          plotStatus: 'SUBMITTED',
          subPlot: false,
          parentNo: null,
        },
        {
          layerId: 2,
          featureId: 5,
          plotNo: '50.1',
          ...place,
          plotStatus: 'APPROVED',
          subPlot: true,
          parentNo: '50',
        },
        {
          layerId: 2,
          featureId: 6,
          plotNo: null,
          ...place,
          plotStatus: null,
          subPlot: false,
          parentNo: null,
        },
      ]),
    );
    await settle();
    const text = el.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('Survey waiting for review');
    expect(text).toContain('Sub-plot of 50, not surveyed');
    expect(text).toContain('Plot #6');
    expect(text).toContain('Not surveyed');
  });

  it('filters by scheme (dropping a file of another scheme) and downloads the Excel file with the filters', async () => {
    const { http, settle, choose, button, type } = open(true);
    http.expectOne((r) => r.url === API).flush(page([]));
    await settle();
    choose('#plots-file', '3');
    http.expectOne((r) => r.url === API && r.params.get('layerId') === '3').flush(page([]));
    await settle();
    choose('#plots-scheme', '30');
    const req = http.expectOne((r) => r.url === API);
    expect(req.request.params.get('schemeCd')).toBe('30');
    expect(req.request.params.has('layerId')).toBe(false);
    req.flush(page([]));
    await settle();
    type('#plots-q', ' 45 ');
    await new Promise((resolve) => setTimeout(resolve, 300));
    http.expectOne((r) => r.url === API && r.params.get('q') === '45').flush(page([]));
    await settle();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:csv');
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    button('Download Excel').click();
    const csv = http.expectOne((r) => r.url === `${API}.xlsx`);
    expect(csv.request.params.get('tab')).toBe('surveyed');
    expect(csv.request.params.get('q')).toBe('45');
    expect(csv.request.params.has('page')).toBe(false);
    csv.flush(new Blob(['a']));
    await settle();
    expect(click).toHaveBeenCalled();
  });

  it('filters by zone (its schemes only, clearing scheme and file); there is no surveyor filter', async () => {
    const { http, el, settle, choose } = open(false);
    http.expectOne((r) => r.url === API).flush(page([]));
    await settle();
    choose('#plots-scheme', '30');
    http.expectOne((r) => r.url === API && r.params.get('schemeCd') === '30').flush(page([]));
    await settle();
    choose('#plots-zone', '21');
    const req = http.expectOne((r) => r.url === API);
    expect(req.request.params.get('zoneCd')).toBe('21');
    expect(req.request.params.has('schemeCd')).toBe(false);
    req.flush(page([]));
    await settle();
    const schemes = [...el.querySelectorAll<HTMLOptionElement>('#plots-scheme option')].map((o) =>
      o.textContent!.trim(),
    );
    expect(schemes).toEqual(['All schemes', 'Yojana 3']);
    const files = [...el.querySelectorAll<HTMLOptionElement>('#plots-file option')].map((o) =>
      o.textContent!.trim(),
    );
    expect(files).toEqual(['All files', 'Malihabad']);
    expect(el.querySelector('#plots-surveyor')).toBeNull();
  });

  it('drops the date filters on a tab switch, because their boxes are gone', async () => {
    const { http, el, settle } = open(false);
    http.expectOne((r) => r.url === API).flush(page([]));
    await settle();
    const from = el.querySelector<HTMLInputElement>('#plots-from')!;
    from.value = '2026-11-01';
    from.dispatchEvent(new Event('change'));
    http.expectOne((r) => r.url === API && r.params.has('from')).flush(page([]));
    await settle();
    el.querySelectorAll<HTMLButtonElement>('[role=tab]')[1]!.click();
    const pending = http.expectOne((r) => r.url === API && r.params.get('tab') === 'pending');
    expect(pending.request.params.has('from')).toBe(false);
    pending.flush(page([]));
    await settle();
    el.querySelectorAll<HTMLButtonElement>('[role=tab]')[0]!.click();
    const back = http.expectOne((r) => r.url === API && r.params.get('tab') === 'surveyed');
    expect(back.request.params.has('from')).toBe(false);
    back.flush(page([]));
  });

  it('says why the list could not be read', async () => {
    const { http, el, settle } = open(false);
    http
      .expectOne((r) => r.url === API)
      .flush(
        { message: 'Too many files: choose a scheme or a file first' },
        { status: 400, statusText: 'Bad Request' },
      );
    await settle();
    expect(el.querySelector('[role=alert]')?.textContent).toContain('Too many files');
  });
  /**
   * Both kinds seen: schemes 2 surveyed plots, villages 1. Village V4 lies in Yojana 2 (zone 1), vetican v1 in Vetican
   * (zone 17).
   */
  const villages = (rows: object[] = []) =>
    page(rows, {
      kinds: { scheme: 2, village: 1 },
      zones: [
        { zoneCd: 20, name: 'Pda Zone 1' },
        { zoneCd: 17, name: 'Zone 17' },
      ],
      schemes: [
        { schemeCd: 30, zoneCd: 20, name: 'Yojana 2' },
        { schemeCd: 18, zoneCd: 17, name: 'Vetican' },
      ],
      villages: [
        { villageCd: -34, name: 'Village V4', schemeCds: [30] },
        { villageCd: -35, name: 'vetican v1', schemeCds: [18] },
      ],
      files: [
        { layerId: 8, schemeCd: -34, name: 'V4 file' },
        { layerId: 9, schemeCd: -35, name: 'vetican v1' },
      ],
    });

  it('names no village on the schemes side, and shows no switch to someone who sees only schemes', async () => {
    const { http, el, settle } = open(false);
    const req = http.expectOne((r) => r.url === API);
    expect(req.request.params.get('kind')).toBe('scheme');
    req.flush(page([surveyed({})]));
    await settle();
    expect(el.querySelector('[aria-pressed]')).toBeNull();
    const heads = [...el.querySelectorAll('th')].map((th) => th.textContent!.trim());
    expect(heads).toEqual(['Plot', 'Zone', 'Scheme, file', 'Surveyor', 'Surveyed', 'Approved']);
    expect(el.querySelector('#plots-village')).toBeNull();
  });

  it('switches to villages: zone, scheme and village filters, village columns, the side in the address; back restores the scheme', async () => {
    const { http, el, settle, choose, button } = open(false);
    const router = TestBed.inject(Router);
    http.expectOne((r) => r.url === API).flush(page([], { kinds: { scheme: 2, village: 1 } }));
    await settle();
    expect(button('Schemes (2)').getAttribute('aria-pressed')).toBe('true');
    choose('#plots-scheme', '30');
    http
      .expectOne((r) => r.url === API && r.params.get('schemeCd') === '30')
      .flush(page([], { kinds: { scheme: 2, village: 1 } }));
    await settle();
    button('Villages (1)').click();
    const req = http.expectOne((r) => r.url === API);
    expect(req.request.params.get('kind')).toBe('village');
    expect(req.request.params.has('schemeCd')).toBe(false);
    req.flush(
      villages([
        surveyed({
          layerId: 9,
          villageName: 'vetican v1',
          schemeName: 'Vetican',
          fileName: 'vetican v1 file',
          zoneName: 'Zone 17',
        }),
      ]),
    );
    await settle();
    expect(router.url).toBe('/?kind=village');
    const heads = [...el.querySelectorAll('th')].map((th) => th.textContent!.trim());
    expect(heads).toEqual([
      'Plot',
      'Zone',
      'Scheme',
      'Village, file',
      'Surveyor',
      'Surveyed',
      'Approved',
    ]);
    const cells = [...el.querySelectorAll('tbody tr td')].map((td) =>
      td.textContent!.replace(/\s+/g, ' ').trim(),
    );
    expect(cells.slice(1, 4)).toEqual(['Zone 17', 'Vetican', 'vetican v1 vetican v1 file']);
    const options = (id: string) =>
      [...el.querySelectorAll<HTMLOptionElement>(`${id} option`)].map((o) => o.textContent!.trim());
    expect(options('#plots-village')).toEqual(['All villages', 'Village V4', 'vetican v1']);
    choose('#plots-scheme', '18');
    const scheme = http.expectOne((r) => r.url === API && r.params.get('schemeCd') === '18');
    expect(scheme.request.params.get('kind')).toBe('village');
    scheme.flush(villages());
    await settle();
    expect(options('#plots-village')).toEqual(['All villages', 'vetican v1']);
    expect(options('#plots-file')).toEqual(expect.arrayContaining(['vetican v1']));
    expect(options('#plots-file')).not.toContain('V4 file');
    choose('#plots-village', '-35');
    const village = http.expectOne((r) => r.url === API && r.params.get('villageCd') === '-35');
    expect(village.request.params.get('schemeCd')).toBe('18');
    village.flush(villages());
    await settle();
    button('Schemes (2)').click();
    const back = http.expectOne((r) => r.url === API);
    expect(back.request.params.get('kind')).toBe('scheme');
    expect(back.request.params.get('schemeCd')).toBe('30');
    expect(back.request.params.has('villageCd')).toBe(false);
    back.flush(page([], { kinds: { scheme: 2, village: 1 } }));
    await settle();
    expect(router.url).toBe('/');
  });

  it("moves someone who sees only villages' files to the villages side", async () => {
    const { http, el, settle } = open(false);
    http.expectOne((r) => r.url === API).flush(page([], { kinds: { scheme: null, village: 1 } }));
    await settle();
    const req = http.expectOne((r) => r.url === API);
    expect(req.request.params.get('kind')).toBe('village');
    req.flush(villages());
    await settle();
    expect(el.querySelector('#plots-village')).not.toBeNull();
  });

  it('names the villages download apart', async () => {
    const { http, settle, button } = open(true);
    http.expectOne((r) => r.url === API).flush(page([], { kinds: { scheme: 2, village: 1 } }));
    await settle();
    button('Villages (1)').click();
    http.expectOne((r) => r.url === API).flush(villages());
    await settle();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    let name = '';
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      name = this.download;
    });
    button('Download Excel').click();
    const file = http.expectOne((r) => r.url === `${API}.xlsx`);
    expect(file.request.params.get('kind')).toBe('village');
    file.flush(new Blob(['a']));
    await settle();
    expect(name).toBe('surveyed-data-villages.xlsx');
  });
});
