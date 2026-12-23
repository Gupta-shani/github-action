import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Dashboard } from './dashboard';
import { DAY } from './dashboard.model';
import { By } from '@angular/platform-browser';
import { AuthService } from '../../core/services/auth.service';
import { fakeMapEngine } from '../../shared/map/testing';
import { GisService } from '../../core/services/gis.service';
import { SurveyMap } from './survey-map';
import { type DashboardData, DashboardService } from './services/dashboard.service';

const NOW = Date.now();
const DATA: DashboardData = {
  zones: [
    { id: '2', name: 'Pda Zone 1' },
    { id: '3', name: 'Pda Zone 2' },
  ],
  projects: [
    {
      id: '10',
      zone: '2',
      name: 'Yojana 1',
      features: 300,
      failedFiles: 1,
      lat: 25.45,
      lon: 81.84,
    },
    { id: '11', zone: '2', name: 'Yojana 2', features: 20, failedFiles: 0, lat: null, lon: null },
    {
      id: '12',
      zone: '3',
      name: 'Pda Scheme z2',
      features: 90,
      failedFiles: 0,
      lat: 25.4,
      lon: 81.9,
    },
  ],
  surveyors: [
    { id: 'u1', name: 'Asha' },
    { id: 'u2', name: 'Bela' },
  ],
  registered: [{ user: 'u1', node: '1', level: 1 }],
  surveys: [
    {
      id: 's1',
      project: '10',
      user: 'u1',
      feature: 'F1',
      layer: 'schools',
      plotId: 1,
      plotNo: null,
      kind: 'EDIT',
      resubmits: null,
      t: NOW - DAY,
      status: 'approved',
      lat: 25.45,
      lon: 81.84,
    },
    {
      id: 's2',
      project: '10',
      user: 'u2',
      feature: 'F2',
      layer: 'schools',
      plotId: 2,
      plotNo: null,
      kind: 'EDIT',
      resubmits: null,
      t: NOW - 2 * DAY,
      status: 'rejected',
      lat: 25.45,
      lon: 81.84,
    },
    {
      id: 's3',
      project: '10',
      user: 'u2',
      feature: 'F3',
      layer: 'schools',
      plotId: 3,
      plotNo: null,
      kind: 'EDIT',
      resubmits: null,
      t: NOW - 3 * DAY,
      status: 'submitted',
      lat: 25.45,
      lon: 81.84,
    },
  ],
  truncated: false,
};

describe('Dashboard', () => {
  async function setup(
    load: () => Promise<DashboardData> = () => Promise.resolve(DATA),
    permissions = ['survey.VIEW', 'gis_file.VIEW'],
  ) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: DashboardService, useValue: { load } },
        {
          provide: AuthService,
          useValue: {
            can: (p: string) => permissions.includes(p),
            session: () => ({ user: { fullName: 'Asha Verma' } }),
          },
        },
        fakeMapEngine().provider,
        {
          provide: GisService,
          useValue: { basemaps: async () => [], layers: async () => [], datasets: async () => [] },
        },
      ],
    });
    const fixture = TestBed.createComponent(Dashboard);
    fixture.detectChanges();
    // The data arrives, then the loading ends: a turn for each.
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    const choose = (id: string, value: string) => {
      const select = page.querySelector<HTMLSelectElement>(`#${id}`)!;
      select.value = value;
      select.dispatchEvent(new Event('change'));
      fixture.detectChanges();
    };
    const kpis = () => [...page.querySelectorAll('.kc')].map((c) => c.textContent ?? '');
    return { fixture, page, choose, kpis };
  }

  afterEach(() => TestBed.resetTestingModule());

  it('shows the seven summary cards and every section', async () => {
    const { page, kpis } = await setup();
    expect(page.querySelector('h1')?.textContent?.trim()).toBe('Dashboard');
    expect(page.textContent).toMatch(/Good (morning|afternoon|evening), Asha Verma/);
    expect(page.textContent).not.toContain('Sample data');
    expect(kpis().length).toBe(7);
    expect(kpis()[0]).toContain('Zones / Schemes');
    expect(kpis()[1]).toContain('Total GIS features');
    expect(kpis()[1]).toContain('410');
    expect([...page.querySelectorAll('.kc .kc-l')].map((l) => l.textContent?.trim())).toEqual([
      'Zones / Schemes',
      'Total GIS features',
      'Surveys conducted',
      'Registered surveyors',
      'Approved',
      'Waiting for review',
      'Rejected',
    ]);
    const headings = [...page.querySelectorAll('h2')].map((h) => h.textContent?.trim());
    expect(headings).toEqual([
      'Survey review pipeline',
      'Date-wise survey count',
      'User-wise survey status',
      'Scheme-wise completion',
      'GIS survey status map',
    ]);
  });

  it('shows where the surveys stand in the review ring, with counts that add up', async () => {
    const { page } = await setup();
    const ring = page.querySelector('[aria-labelledby=pipeline-title]')!;
    const labels = [...ring.querySelectorAll('.pipe-leg .text-label')].map((l) =>
      l.textContent?.trim(),
    );
    expect(labels).toEqual(['Approved', 'Waiting for review', 'Returned', 'Rejected']);
    const counts = [...ring.querySelectorAll('.pipe-leg b')].map((b) => Number(b.textContent));
    const total = counts.reduce((a, b) => a + b, 0);
    expect(ring.textContent).toContain(`Where this period's ${total} surveys stand`);
    expect(ring.querySelectorAll('circle.pipe-arc').length).toBe(counts.filter(Boolean).length);
    expect(ring.querySelector('.pipe-num')!.textContent?.trim()).toBe(String(total));
    expect(ring.querySelector('.pipe-cap')!.textContent?.trim()).toBe('surveys');
    expect(ring.textContent).toContain('Oldest waiting');
  });

  it('names the status in the middle of the ring under the pointer, and picks one to narrow the chart and map', async () => {
    const { fixture, page } = await setup();
    const ring = page.querySelector('[aria-labelledby=pipeline-title]')!;
    const rows = () => [...ring.querySelectorAll<HTMLButtonElement>('.pipe-leg')];
    const approved = rows()[0]!;
    const count = approved.querySelector('b')!.textContent;
    approved.dispatchEvent(new Event('pointerenter'));
    fixture.detectChanges();
    expect(ring.querySelector('.pipe-num')!.textContent?.trim()).toBe(count);
    expect(ring.querySelector('.pipe-cap')!.textContent?.trim()).toBe('Approved');
    expect(ring.querySelectorAll('.pipe-arc.dim').length).toBeGreaterThan(0);
    approved.dispatchEvent(new Event('pointerleave'));
    fixture.detectChanges();
    expect(ring.querySelector('.pipe-cap')!.textContent?.trim()).toBe('surveys');
    const chartTotal = () => page.querySelector('[aria-labelledby=date-title]')!.textContent;
    const before = chartTotal();
    approved.click();
    fixture.detectChanges();
    expect(rows()[0]!.getAttribute('aria-pressed')).toBe('true');
    expect(chartTotal()).not.toBe(before);
    rows()[0]!.click();
    fixture.detectChanges();
    expect(rows()[0]!.getAttribute('aria-pressed')).toBe('false');
    expect(chartTotal()).toBe(before);
  });

  it('says when the figures were read, and reads them again with Sync', async () => {
    let calls = 0;
    const { fixture, page } = await setup(() => {
      calls++;
      return Promise.resolve(DATA);
    });
    expect(calls).toBe(1);
    expect(page.textContent).toMatch(/Updated \d{2}:\d{2}/);
    page.querySelector<HTMLButtonElement>('button[data-action=sync]')!.click();
    await fixture.whenStable();
    expect(calls).toBe(2);
  });

  it('offers only the zones and projects of the area', async () => {
    const { page, choose } = await setup();
    const options = (id: string) =>
      [...page.querySelectorAll(`#${id} option`)].map((o) => o.textContent?.trim());
    expect(options('zone')).toEqual(['All zones', 'Pda Zone 1', 'Pda Zone 2']);
    expect(options('project')).toEqual(['All schemes', 'Yojana 1', 'Yojana 2', 'Pda Scheme z2']);
    choose('zone', '3');
    expect(page.querySelector('#schemes-title')!.closest('section')!.textContent).not.toContain(
      'Yojana 1',
    );
  });

  it('lists the schemes by completion, highest or lowest first or by name', async () => {
    const { fixture, page } = await setup();
    const names = () =>
      [...page.querySelectorAll('[aria-labelledby=schemes-title] li .truncate.text-sm')].map((n) =>
        n.textContent?.trim(),
      );
    const pcts = () =>
      [...page.querySelectorAll('[aria-labelledby=schemes-title] li b')].map((b) =>
        parseInt(b.textContent ?? '', 10),
      );
    expect(names().length).toBe(3);
    const order = (label: string) => {
      const button = [
        ...page.querySelectorAll<HTMLButtonElement>('[aria-label="Sort schemes"] button'),
      ].find((b) => b.textContent?.trim() === label)!;
      button.click();
      fixture.detectChanges();
      expect(button.getAttribute('aria-pressed')).toBe('true');
    };
    expect(pcts()).toEqual([...pcts()].sort((a, b) => b - a));
    order('Low');
    expect(pcts()).toEqual([...pcts()].sort((a, b) => a - b));
    order('A–Z');
    expect(names()).toEqual(['Pda Scheme z2', 'Yojana 1', 'Yojana 2']);
  });

  it('shows the whole dashboard for a scheme clicked in the list or on the map, and all again on a second click', async () => {
    const { fixture, page, kpis } = await setup();
    const select = (id: string) => page.querySelector<HTMLSelectElement>(`#${id}`)!.value;
    page
      .querySelector<HTMLButtonElement>('button[aria-label="Show the data of Yojana 2"]')!
      .click();
    fixture.detectChanges();
    expect([select('zone'), select('project')]).toEqual(['all', '11']);
    expect(kpis()[1]).toContain('20');
    // The other schemes stay, to pick another.
    expect(page.querySelectorAll('[aria-labelledby=schemes-title] li').length).toBe(3);
    const picked = page.querySelector<HTMLButtonElement>(
      '[aria-labelledby=schemes-title] li [aria-pressed=true]',
    )!;
    expect(picked.textContent).toContain('Yojana 2');
    picked.click();
    fixture.detectChanges();
    expect([select('zone'), select('project')]).toEqual(['all', 'all']);

    // A plot clicked on the map names its scheme (the map itself is tested in survey-map.spec.ts).
    fixture.debugElement.query(By.directive(SurveyMap)).componentInstance.pick.emit('10');
    fixture.detectChanges();
    expect([select('zone'), select('project')]).toEqual(['all', '10']);
  });

  it('opens a summary card on a click only for a role that may open its list, and says so', async () => {
    const { page } = await setup(undefined, [
      'survey.VIEW',
      'gis_file.VIEW',
      'hierarchy_admin.VIEW',
      'user_admin.VIEW',
    ]);
    const card = (root: HTMLElement, name: string) =>
      [...root.querySelectorAll<HTMLElement>('.kc')].find((c) => c.textContent?.includes(name))!;
    const linked = (root: HTMLElement) =>
      [...root.querySelectorAll('.kc.kc-link')].map((c) => c.querySelector('.kc-l')?.textContent);
    expect(linked(page)).toEqual([
      'Zones / Schemes',
      'Total GIS features',
      'Registered surveyors',
      'Waiting for review',
      'Rejected',
    ]);
    expect(card(page, 'Waiting for review').textContent).toContain('Review →');
    expect(card(page, 'Total GIS features').textContent).toContain('1 file failed');
    expect(card(page, 'Approved').getAttribute('role')).toBeNull();
    expect(page.querySelectorAll('.kc button').length).toBe(0);
    TestBed.resetTestingModule();
    const { page: other } = await setup(undefined, []);
    expect(linked(other)).toEqual([]);
    expect(other.textContent).toContain('1 file failed');
    expect(other.textContent).not.toContain('Review →');
    TestBed.resetTestingModule();
    const { page: limited } = await setup();
    expect(linked(limited)).toEqual(['Total GIS features', 'Waiting for review', 'Rejected']);
  });

  it('says so when no survey has arrived yet', async () => {
    const { page } = await setup(() => Promise.resolve({ ...DATA, surveyors: [], surveys: [] }));
    expect(page.textContent).toContain('No survey data yet');
    expect(page.textContent).toContain('No surveys match these filters.');
  });

  it('says when only the newest surveys of the year are counted', async () => {
    const { page } = await setup();
    expect(page.textContent).not.toContain('Only the newest');
    TestBed.resetTestingModule();
    const { page: capped } = await setup(() => Promise.resolve({ ...DATA, truncated: true }));
    expect(capped.textContent).toContain(
      'Only the newest 20000 surveys of the year are counted here.',
    );
  });

  it('shows why the dashboard could not be loaded', async () => {
    const { page } = await setup(() =>
      Promise.reject(new HttpErrorResponse({ status: 403, error: { message: 'Not allowed' } })),
    );
    expect(page.querySelector('[role=alert]')?.textContent).toContain('Not allowed');
  });

  it('can show the last 7 days', async () => {
    const { page, choose } = await setup();
    expect(page.querySelectorAll('app-count-line .cell').length).toBe(30);
    choose('period', '7');
    expect(page.querySelectorAll('app-count-line .cell').length).toBe(7);
  });

  it('shows the chart per week too', async () => {
    const { fixture, page } = await setup();
    const weekly = [...page.querySelectorAll<HTMLButtonElement>('.seg button')].find(
      (b) => b.textContent?.trim() === 'Weekly',
    )!;
    weekly.click();
    fixture.detectChanges();
    expect(weekly.getAttribute('aria-pressed')).toBe('true');
    expect(page.querySelectorAll('app-count-line .cell').length).toBe(8);
    expect(page.querySelector('[aria-labelledby=date-title]')!.textContent).toContain(
      'Surveys per week, last 8 weeks',
    );
  });

  it('sorts the surveyor table by a column, and flips the direction on a second click', async () => {
    const { fixture, page } = await setup();
    const table = page.querySelector('section[aria-labelledby=team-title]')!;
    const names = () =>
      [...table.querySelectorAll('tbody th .truncate')]
        .filter((n) => n.tagName === 'SPAN')
        .map((n) => n.textContent?.trim());
    const sortBy = (label: string) => {
      table.querySelector<HTMLButtonElement>(`button[aria-label="Sort by ${label}"]`)!.click();
      fixture.detectChanges();
    };
    sortBy('Surveyor');
    expect(table.querySelector('th[aria-sort=descending]')?.textContent).toContain('Surveyor');
    expect(names()).toEqual(['Bela', 'Asha']);
    sortBy('Surveyor');
    expect(names()).toEqual(['Asha', 'Bela']);
  });

  it('counts the failed GIS files of the area in the GIS features card', async () => {
    const { page } = await setup();
    const card = [...page.querySelectorAll('.kc')].find((c) =>
      c.textContent?.includes('Total GIS features'),
    )!;
    expect(card.querySelector('.tag-err')!.textContent).toContain('1 file failed');
  });
});
