import {
  CHART_WEEKS,
  DAY,
  VILLAGES_GROUP,
  type Filters,
  type Status,
  type Survey,
  type SurveyData,
  buildDashboard,
  projectOptions,
  sortTeam,
  zoneOptions,
} from './dashboard.model';

const TODAY = Date.UTC(2026, 10, 13);
const HOUR = 3_600_000;

const survey = (
  id: string,
  project: string,
  user: string,
  daysAgo: number,
  status: Status,
): Survey => ({
  id,
  project,
  user,
  feature: `F-${id}`,
  layer: 'schools',
  plotId: Number(id.replace(/\D/g, '')),
  plotNo: null,
  kind: 'EDIT',
  t: TODAY - daysAgo * DAY + 9 * HOUR,
  status,
  resubmits: null,
  lat: 25.45,
  lon: 81.85,
});

// Areas: p1 has 4 (4 surveyed: 2 completed, 1 returned, 1 rejected; 1 failed GIS file), p2 has 2 (1 surveyed, completed),
// p3 has 3 (2 surveyed: 1 rejected, 1 completed).
const DATA: SurveyData = {
  zones: [
    { id: 'z1', name: 'Zone A' },
    { id: 'z2', name: 'Zone B' },
  ],
  projects: [
    {
      id: 'p1',
      zone: 'z1',
      name: 'Project A',
      features: 4,
      failedFiles: 1,
      lat: 25.45,
      lon: 81.83,
    },
    {
      id: 'p2',
      zone: 'z1',
      name: 'Project B',
      features: 2,
      failedFiles: 0,
      lat: 25.44,
      lon: 81.85,
    },
    {
      id: 'p3',
      zone: 'z2',
      name: 'Project C',
      features: 3,
      failedFiles: 0,
      lat: 25.4,
      lon: 81.87,
    },
  ],
  surveyors: [
    { id: 'u1', name: 'Asha' },
    { id: 'u2', name: 'Bela' },
  ],
  // u1 everywhere (level 1), u3 in zone z1, u4 in scheme p3 and in z1 (counted once).
  registered: [
    { user: 'u1', node: '1', level: 1 },
    { user: 'u3', node: 'z1', level: 2 },
    { user: 'u4', node: 'p3', level: 3 },
    { user: 'u4', node: 'z1', level: 2 },
  ],
  surveys: [
    survey('s1', 'p1', 'u1', 0, 'approved'),
    survey('s2', 'p1', 'u1', 1, 'submitted'),
    survey('s3', 'p1', 'u2', 3, 'returned'),
    survey('s4', 'p1', 'u2', 10, 'rejected'),
    survey('s5', 'p2', 'u1', 2, 'approved'),
    survey('s6', 'p3', 'u2', 20, 'rejected'),
    survey('s7', 'p3', 'u2', 40, 'approved'),
  ],
};

const view = (filters: Partial<Filters> = {}) =>
  buildDashboard(DATA, { zone: 'all', project: 'all', days: 30, ...filters }, TODAY);

describe('buildDashboard', () => {
  it('counts areas, completed and pending surveys, and the share completed', () => {
    const v = view();
    // Completed: latest survey approved or waiting for review (s1, s2, s5, s7); returned s3 and rejected s4, s6 are pending.
    expect([v.total, v.done, v.pending, v.pct]).toEqual([9, 4, 5, 44]);
    expect(v.cards).toMatchObject({
      zones: 2,
      schemes: 3,
      activeSchemes: 3,
      villagesOnly: false,
      surveys: 6,
      failedFiles: 1,
      activeSurveyors: 2,
      registeredSurveyors: 3,
      statuses: { approved: 2, submitted: 1, returned: 1, rejected: 2 },
    });
  });

  it('counts registered surveyors with a place in the zone or scheme chosen, each person once', () => {
    expect(view({ zone: 'z2' }).cards.registeredSurveyors).toBe(2); // u1 (everywhere), u4 (p3)
    expect(view({ zone: 'z1', project: 'p2' }).cards.registeredSurveyors).toBe(3); // u1, u3 and u4 by zone z1
    expect(
      buildDashboard({ ...DATA, registered: [] }, { zone: 'all', project: 'all', days: 30 }, TODAY)
        .cards.registeredSurveyors,
    ).toBe(0);
  });

  it('counts each day of the period for the lines under the cards', () => {
    const { spark } = view().cards;
    expect(spark.surveys.length).toBe(30);
    expect(spark.surveys.reduce((a, b) => a + b, 0)).toBe(6);
    expect(spark.surveys.at(-1)).toBe(1); // today: s1
    expect(spark.approved.at(-1)).toBe(1);
    expect(spark.submitted.at(-2)).toBe(1); // yesterday: s2
    expect(spark.rejected.reduce((a, b) => a + b, 0)).toBe(2);
    expect(spark.surveyors.at(-1)).toBe(1);
    expect(view({ days: 7 }).cards.spark.surveys.length).toBe(7);
  });

  /** DATA with a village (its own file of 5 plots, 2 surveyed: 1 approved, 1 waiting) in the Villages group. */
  const withVillage: SurveyData = {
    ...DATA,
    zones: [...DATA.zones, { id: VILLAGES_GROUP, name: 'Villages' }],
    projects: [
      ...DATA.projects,
      {
        id: '-34',
        zone: VILLAGES_GROUP,
        name: 'Village V4',
        features: 5,
        failedFiles: 0,
        lat: 25.4,
        lon: 81.8,
      },
    ],
    surveys: [
      ...DATA.surveys,
      survey('s8', '-34', 'u1', 1, 'approved'),
      survey('s9', '-34', 'u2', 2, 'submitted'),
    ],
  };
  const villageView = (filters: Partial<Filters> = {}) =>
    buildDashboard(withVillage, { zone: 'all', project: 'all', days: 30, ...filters }, TODAY);

  it("lists villages in their own group after the zones, never adding their plots to the schemes'", () => {
    const v = villageView();
    // The ground totals stay the schemes' (9 plots, 4 done); the village's surveys still count as surveys made.
    expect([v.total, v.done]).toEqual([9, 4]);
    expect(v.cards).toMatchObject({ zones: 2, schemes: 3, surveys: 8 });
    const group = v.zoneRows.filter((r) => r.zone === VILLAGES_GROUP);
    expect(group.map((r) => [r.name, r.features, r.done])).toEqual([
      ['Villages', 5, 2],
      ['Village V4', 5, 2],
    ]);
    expect(v.zoneRows.at(-1)!.name).toBe('Village V4');
  });

  it("counts a village's own plots when only villages are in view", () => {
    const v = villageView({ zone: VILLAGES_GROUP });
    expect([v.total, v.done, v.pct]).toEqual([5, 2, 40]);
    expect(v.cards).toMatchObject({ schemes: 1, villagesOnly: true });
  });

  it('says how many zones the schemes are in', () => {
    expect(view().cards.zones).toBe(2);
    expect(view({ zone: 'z2' }).cards.zones).toBe(1);
    expect(view({ zone: 'z2', project: 'p1' }).cards.zones).toBe(0);
  });

  it('compares the period with the one before it', () => {
    expect(view().cards.change).toBe(500);
    expect(view({ days: 7 }).cards.change).toBe(300);
    expect(view({ zone: 'z2', project: 'p3', days: 7 }).cards.change).toBeNull();
  });

  it('narrows everything to the chosen zone or project', () => {
    const zone = view({ zone: 'z1' });
    expect([zone.total, zone.done, zone.cards.surveys]).toEqual([6, 3, 5]);
    const project = view({ project: 'p3' });
    expect([project.total, project.done, project.cards.surveys]).toEqual([3, 1, 1]);
    expect(project.scope).toBe('Zone-wise survey monitoring for all zones, Project C.');
    expect(zone.scope).toBe('Zone-wise survey monitoring for Zone A.');
  });

  it('keeps every scheme of the zone choice in the zone table, to pick another; the map shows the chosen one', () => {
    const project = view({ project: 'p3' });
    expect(project.zoneRows.map((r) => r.name)).toEqual([
      'Zone A',
      'Project A',
      'Project B',
      'Zone B',
      'Project C',
    ]);
    expect(project.mapSchemes.map((p) => p.id)).toEqual(['p3']);
    expect(view({ zone: 'z1' }).mapSchemes.map((p) => p.id)).toEqual(['p1', 'p2']);
    const zone = view({ zone: 'z2', project: 'p3' });
    expect(zone.zoneRows.map((r) => r.name)).toEqual(['Zone B', 'Project C']);
  });

  it('lists each zone followed by its projects', () => {
    expect(view().zoneRows.map((r) => [r.name, r.zone, r.project, r.done, r.pct])).toEqual([
      ['Zone A', 'z1', null, 3, 50],
      ['Project A', 'z1', 'p1', 2, 50],
      ['Project B', 'z1', 'p2', 1, 50],
      ['Zone B', 'z2', null, 1, 33],
      ['Project C', 'z2', 'p3', 1, 33],
    ]);
    expect(view().schemeRows.map((r) => [r.name, r.zoneName, r.done, r.features])).toEqual([
      ['Project A', 'Zone A', 2, 4],
      ['Project B', 'Zone A', 1, 2],
      ['Project C', 'Zone B', 1, 3],
    ]);
  });

  it('names each day of the chart with its count, for hover', () => {
    const v = view();
    expect(v.chart.daily.at(-1)!.tip).toMatch(/^\d{2}\/\d{2}\/\d{4}: 1 survey$/);
    expect(v.chart.daily.at(-1)!.label).toBe('13/11');
  });

  it('counts a plot surveyed twice as one area, coloured by its latest survey', () => {
    // s6 (rejected, 20 days ago) is visited again today and approved: still one area, now approved.
    const again = { ...survey('s8', 'p3', 'u2', 0, 'approved'), feature: 'F-s6' };
    const v = buildDashboard(
      { ...DATA, surveys: [...DATA.surveys, again] },
      { zone: 'all', project: 'all', days: 30 },
      TODAY,
    );
    const before = view();
    // The rejected area is now completed.
    expect([v.done, v.pending]).toEqual([before.done + 1, before.pending - 1]);
    expect(v.mapSurveys.length).toBe(before.mapSurveys.length);
    const count = (dots: { status: Status }[], status: Status) =>
      dots.filter((d) => d.status === status).length;
    expect(count(v.mapSurveys, 'approved')).toBe(count(before.mapSurveys, 'approved') + 1);
    expect(count(v.mapSurveys, 'rejected')).toBe(count(before.mapSurveys, 'rejected') - 1);
    expect(v.mapSurveys.find((d) => d.id === 's8')?.status).toBe('approved'); // in place of s6
  });

  it('puts a dot on the map for each surveyed area, where its latest survey was made', () => {
    const v = view();
    expect(v.mapSurveys.length).toBe(7);
    expect(v.mapSurveys.find((d) => d.id === 's1')).toEqual({
      id: 's1',
      scheme: 'p1',
      status: 'approved',
      lon: 81.85,
      lat: 25.45,
    });
    expect(v.mapLabel).toBe(
      'Map of 7 surveyed areas, coloured by status, and 2 areas not yet surveyed.',
    );
    // A scheme cannot show more dots than it has areas.
    const small = buildDashboard(
      { ...DATA, projects: DATA.projects.map((p) => (p.id === 'p1' ? { ...p, features: 2 } : p)) },
      { zone: 'all', project: 'p1', days: 30 },
      TODAY,
    );
    expect(small.mapSurveys.map((d) => d.id).sort()).toEqual(['s1', 's2']); // the newest two
  });

  it('makes one bar per day of the period, and one per week of the last weeks', () => {
    const week = view({ days: 7 });
    expect(week.chart.daily.length).toBe(7);
    expect(week.chart.daily.reduce((sum, b) => sum + b.count, 0)).toBe(4);
    expect(view().chart.daily.length).toBe(30);
    const weekly = view().chart.weekly;
    expect(weekly.length).toBe(CHART_WEEKS);
    // The last week is the 7 days up to today (s1, s2, s5, s3); then s4 (10 days ago), s6 (20) and s7 (40).
    expect(weekly.map((w) => w.count)).toEqual([0, 0, 1, 0, 0, 1, 1, 4]);
    expect(weekly.at(-1)!.tip).toMatch(/^Week from 07\/11\/2026: 4 surveys$/);
  });

  it('keeps the date chart on every survey of the period, whatever zone or scheme is chosen', () => {
    const all = view({ days: 7 });
    for (const choice of [{ zone: 'z2' }, { project: 'p1' }, { zone: 'z2', project: 'p1' }]) {
      expect(view({ ...choice, days: 7 }).chart).toEqual(all.chart);
    }
  });

  it('counts the plots of failed GIS files of the schemes in view', () => {
    expect(view().cards.failedFiles).toBe(1);
    expect(view({ project: 'p3' }).cards.failedFiles).toBe(0);
  });

  it('completes an area by its latest survey; a survey sent again replaces the returned one', () => {
    const done = (surveys: Survey[]) =>
      buildDashboard({ ...DATA, surveys }, { zone: 'all', project: 'all', days: 30 }, TODAY).done;
    // One plot returned twice: still pending.
    const twice = [
      survey('r1', 'p1', 'u1', 3, 'returned'),
      { ...survey('r2', 'p1', 'u1', 1, 'returned'), feature: 'F-r1', resubmits: 'r1' },
    ];
    expect(done(twice)).toBe(0);
    // Sent again and waiting for review: completed.
    const resent = [
      survey('r1', 'p1', 'u1', 3, 'returned'),
      { ...survey('r2', 'p1', 'u1', 1, 'submitted'), feature: 'F-r1', resubmits: 'r1' },
    ];
    expect(done(resent)).toBe(1);
    // A new plot sent again has a new area key; the link still replaces the returned survey.
    const newPlot = [
      { ...survey('n1', 'p1', 'u1', 3, 'returned'), plotId: null, kind: 'NEW_PLOT' as const },
      {
        ...survey('n2', 'p1', 'u1', 1, 'approved'),
        plotId: null,
        kind: 'NEW_PLOT' as const,
        resubmits: 'n1',
      },
    ];
    expect(done(newPlot)).toBe(1);
    // Approved once, then a later survey of the plot rejected: the latest decides, so it is pending.
    const later = [
      survey('a1', 'p1', 'u1', 3, 'approved'),
      { ...survey('a2', 'p1', 'u1', 1, 'rejected'), feature: 'F-a1' },
    ];
    expect(done(later)).toBe(0);
  });

  it('adds up each surveyor and leaves out those with nothing in the period', () => {
    expect(
      view().team.map((t) => [t.name, t.place, t.total, t.approved, t.pct, t.returned, t.rejected]),
    ).toEqual([
      ['Asha', 'Zone A · Project A', 3, 2, 66, 0, 0],
      ['Bela', 'Zone A · Project A', 3, 0, 0, 1, 2],
    ]);
    expect(view({ project: 'p2' }).team.map((t) => t.name)).toEqual(['Asha']);
  });

  it('counts the plots added, divided and joined in the period', () => {
    const extra = [
      { ...survey('n1', 'p1', 'u1', 0, 'submitted'), kind: 'NEW_PLOT' as const },
      { ...survey('d1', 'p1', 'u1', 1, 'approved'), kind: 'SPLIT' as const },
      { ...survey('d2', 'p1', 'u2', 2, 'submitted'), kind: 'SPLIT' as const },
      { ...survey('j1', 'p1', 'u2', 2, 'approved'), kind: 'MERGE' as const },
    ];
    const v = buildDashboard(
      { ...DATA, surveys: [...extra, ...DATA.surveys] },
      { zone: 'all', project: 'all', days: 30 },
      TODAY,
    );
    expect([v.cards.added, v.cards.divided, v.cards.joined]).toEqual([1, 2, 1]);
  });

  it('handles a choice with no projects without dividing by zero', () => {
    const v = view({ zone: 'z2', project: 'p1' });
    expect([v.total, v.pct, v.team.length, v.cards.schemes, v.cards.surveys]).toEqual([
      0, 0, 0, 0, 0,
    ]);
    // The zone's own schemes stay in the table, to pick one of them.
    expect(v.zoneRows.map((r) => r.name)).toEqual(['Zone B', 'Project C']);
  });

  it('says so when the period has no survey at all', () => {
    const v = buildDashboard(
      { ...DATA, surveys: [] },
      { zone: 'all', project: 'all', days: 30 },
      TODAY,
    );
    expect(v.chart.daily.every((b) => b.count === 0)).toBe(true);
    expect(v.cards.change).toBeNull();
  });
});

describe('sortTeam', () => {
  const rows = view().team;

  it('sorts by a name or a number in either direction, without changing the original', () => {
    expect(sortTeam(rows, { key: 'name', dir: 'desc' }).map((r) => r.name)).toEqual([
      'Bela',
      'Asha',
    ]);
    expect(sortTeam(rows, { key: 'rejected', dir: 'desc' })[0]!.name).toBe('Bela');
    expect(sortTeam(rows, { key: 'last', dir: 'asc' })[0]!.name).toBe('Bela');
    expect(rows.map((r) => r.name)).toEqual(['Asha', 'Bela']);
  });
});

describe('filter options', () => {
  it('offers every zone, and only the projects of the chosen zone', () => {
    expect(zoneOptions(DATA).map((o) => o.value)).toEqual(['all', 'z1', 'z2']);
    expect(projectOptions(DATA, 'all').map((o) => o.value)).toEqual(['all', 'p1', 'p2', 'p3']);
    expect(projectOptions(DATA, 'z1').map((o) => o.value)).toEqual(['all', 'p1', 'p2']);
  });
});
