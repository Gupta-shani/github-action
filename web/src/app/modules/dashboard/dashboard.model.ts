import { t } from '../../core/i18n';

export const DAY = 86_400_000;

export type Status = 'submitted' | 'returned' | 'approved' | 'rejected';

export const STATUS_LABEL: Record<Status, string> = {
  submitted: 'Submitted',
  returned: 'Returned',
  approved: 'Approved',
  rejected: 'Rejected',
};
export const STATUS_COLOR: Record<Status, string> = {
  submitted: '#4E7FC2',
  returned: '#D9962B',
  approved: '#14806E',
  rejected: '#B4453C',
};

export interface Zone {
  id: string;
  name: string;
}
export interface Project {
  id: string;
  zone: string;
  name: string;
  /** Survey areas: the features of the project's GIS files. */
  features: number;
  /** GIS files of the project whose processing failed. */
  failedFiles: number;
  /** The middle of the project's GIS files; null when it has none yet. */
  lat: number | null;
  lon: number | null;
}
export interface Surveyor {
  id: string;
  name: string;
}
/** A registered surveyor's place from Access management: level 1 covers every place, else the zone or scheme it names. */
export interface Registered {
  user: string;
  node: string;
  level: number;
}
export interface Survey {
  id: string;
  project: string;
  user: string;
  feature: string;
  /** The GIS file's layer, the plot's id (null: a plot drawn in the survey, not yet approved) and its Plot_No. */
  layer: string;
  plotId: number | null;
  plotNo: string | null;
  /** What the survey did: a survey of a plot, a new plot, a divide (SPLIT) or a join (MERGE). */
  kind: 'EDIT' | 'NEW_PLOT' | 'SPLIT' | 'MERGE';
  t: number;
  status: Status;
  /** The returned survey this one was sent again in place of; null for a first survey. */
  resubmits: string | null;
  lat: number;
  lon: number;
}
/**
 * The group (in place of a zone) the villages' own files are listed in, after the zones (VILLAGES_GROUP in the API). A
 * village's file covers the same ground as the schemes' files there, so its plots are never added to theirs.
 */
export const VILLAGES_GROUP = 'villages';

/** An area is completed when its latest survey is approved or waiting for review; returned or rejected stays pending. */
export const COMPLETES: ReadonlySet<Status> = new Set<Status>(['approved', 'submitted']);
export interface SurveyData {
  zones: Zone[];
  projects: Project[];
  surveyors: Surveyor[];
  registered: Registered[];
  surveys: Survey[];
}

/** 'all' means no filter. */
export interface Filters {
  zone: string;
  project: string;
  days: 7 | 30;
  /** One review status picked on the ring: the date chart and the map then show only it. */
  status?: Status | '';
}

/** Counts of the summary cards, for the zone, scheme and period chosen. */
export interface Cards {
  zones: number;
  /** Schemes counted (or villages, when only villages are in view) and how many of them had a survey in the period. */
  schemes: number;
  activeSchemes: number;
  villagesOnly: boolean;
  surveys: number;
  /** Surveys of the period against the period before, in %; null when the period before had none. */
  change: number | null;
  added: number;
  divided: number;
  joined: number;
  failedFiles: number;
  activeSurveyors: number;
  /** People whose role may survey, with a place in the zone or scheme chosen. */
  registeredSurveyors: number;
  statuses: Record<Status, number>;
  /** One number per day of the period, oldest first, for the lines under the cards. */
  spark: {
    surveys: number[];
    surveyors: number[];
    approved: number[];
    submitted: number[];
    rejected: number[];
  };
}
/** One bar of the date chart: its count, the name under it (may be empty), and the words shown on hover. */
export interface ChartBar {
  count: number;
  label: string;
  tip: string;
}
export interface ZoneRow {
  /** The zone's id; on a scheme row also the scheme's id (null on the zone's own row). */
  zone: string;
  project: string | null;
  name: string;
  features: number;
  done: number;
  pending: number;
  pct: number;
}
/** A surveyed area on the map: where its latest survey was made, and its review status. */
export interface MapSurvey {
  id: string;
  scheme: string;
  status: Status;
  lon: number;
  lat: number;
}
export type TeamKey = 'name' | 'total' | 'approved' | 'pct' | 'returned' | 'rejected' | 'last';
export interface TeamRow {
  name: string;
  /** Where the surveyor worked most in the period: "Zone 1 · Scheme". */
  place: string;
  total: number;
  approved: number;
  returned: number;
  rejected: number;
  /** Approved of the surveys sent, in %. */
  pct: number;
  lastT: number;
  last: string;
}
export interface DashboardView {
  scope: string;
  cards: Cards;
  total: number;
  done: number;
  pending: number;
  pct: number;
  zoneRows: ZoneRow[];
  /** The schemes of the zone choice, each with its zone's name, for the completion list. */
  schemeRows: (ZoneRow & { zoneName: string })[];
  /** The schemes the map shows: the chosen one, else every scheme of the zone choice. */
  mapSchemes: Project[];
  mapSurveys: MapSurvey[];
  mapLabel: string;
  /** Surveys per day of the period, and per week of the last eight weeks (every survey the person sees). */
  chart: { daily: ChartBar[]; weekly: ChartBar[] };
  /** The date of the oldest survey still waiting for review in the period; empty when none waits. */
  oldestWaiting: string;
  team: TeamRow[];
}

// Times reach the model already moved to the viewer's own time (see toLocal in dashboard.ts), so UTC prints them as local.
const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'UTC',
});
const formatDate = (t: number): string => dateFormat.format(t);
const dayFormat = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: '2-digit',
  timeZone: 'UTC',
});
const formatDay = (t: number): string => dayFormat.format(t);
/** Weeks the weekly chart shows. */
export const CHART_WEEKS = 8;

/** Rounded down, as on the surveyed plots page: 100% only when every one is done. */
const percent = (part: number, whole: number): number =>
  whole ? Math.floor((part / whole) * 100) : 0;

export function zoneOptions(data: SurveyData): { value: string; label: string }[] {
  return [
    { value: 'all', label: 'All zones' },
    ...data.zones.map((z) => ({ value: z.id, label: z.name })),
  ];
}

export function projectOptions(data: SurveyData, zone: string): { value: string; label: string }[] {
  return [
    { value: 'all', label: 'All schemes' },
    ...data.projects
      .filter((p) => zone === 'all' || p.zone === zone)
      .map((p) => ({ value: p.id, label: p.name })),
  ];
}

/**
 * Everything the dashboard shows for one choice of zone, project and period. `today` is midnight UTC of the current day.
 * The zone table and the map list every scheme of the zone choice, so another scheme is one click away; the rest
 * narrows to the chosen scheme.
 */
export function buildDashboard(data: SurveyData, filters: Filters, today: number): DashboardView {
  const inZone = data.projects.filter((p) => filters.zone === 'all' || p.zone === filters.zone);
  const projects = inZone.filter((p) => filters.project === 'all' || p.id === filters.project);
  const inScope = new Set(projects.map((p) => p.id));
  const allTime = data.surveys.filter((s) => inScope.has(s.project));
  const days = filters.days;
  const inPeriod = allTime.filter((s) => s.t >= today - (days - 1) * DAY);

  // Each area is shown with its latest survey: a plot visited again is still one area, and a survey sent again replaces
  // the returned one (a new plot sent again has a new area key, so the returned survey is dropped by its link).
  // The area is completed only when that latest survey is approved or waiting for review (COMPLETES); a returned or
  // rejected one leaves it pending. A project cannot have more done than it has areas.
  const resent = new Set(data.surveys.flatMap((s) => (s.resubmits ? [s.resubmits] : [])));
  const latest = new Map<string, Survey>();
  for (const s of data.surveys) {
    if (resent.has(s.id)) continue;
    const seen = latest.get(s.feature);
    if (!seen || s.t > seen.t) latest.set(s.feature, s);
  }
  // The surveyed areas of each project, oldest first; grouped once, as every scheme row and the map read them.
  const areas = new Map<string, Survey[]>();
  for (const s of latest.values()) {
    const list = areas.get(s.project);
    if (list) list.push(s);
    else areas.set(s.project, [s]);
  }
  for (const list of areas.values()) list.sort((a, b) => a.t - b.t);
  const areasOf = (p: Project): Survey[] => areas.get(p.id) ?? [];
  const doneOf = (p: Project): number =>
    Math.min(p.features, areasOf(p).filter((s) => COMPLETES.has(s.status)).length);
  // Totals of ground count the schemes' plots, or the villages' when only villages are in view: never both together.
  const schemesOnly = projects.filter((p) => p.zone !== VILLAGES_GROUP);
  const counted = schemesOnly.length > 0 ? schemesOnly : projects;
  const total = counted.reduce((n, p) => n + p.features, 0);
  const done = counted.reduce((n, p) => n + doneOf(p), 0);
  const pending = total - done;
  const pct = percent(done, total);

  const previous = allTime.filter(
    (s) => s.t >= today - (2 * days - 1) * DAY && s.t < today - (days - 1) * DAY,
  ).length;
  const change = previous > 0 ? Math.round(((inPeriod.length - previous) / previous) * 100) : null;
  const kindCount = (kind: Survey['kind']) => inPeriod.filter((s) => s.kind === kind).length;
  const [added, divided, joined] = [kindCount('NEW_PLOT'), kindCount('SPLIT'), kindCount('MERGE')];

  const periodDays = Array.from({ length: days }, (_, i) => today - (days - 1 - i) * DAY);
  const onDay = (surveys: Survey[], start: number) =>
    surveys.filter((s) => s.t >= start && s.t < start + DAY);
  const perDay = (surveys: Survey[]): number[] =>
    periodDays.map((start) => onDay(surveys, start).length);
  const ofStatus = (status: Status) => inPeriod.filter((s) => s.status === status);
  const surveyed = new Set(inPeriod.map((s) => s.project));
  const cards: Cards = {
    zones: new Set(schemesOnly.map((p) => p.zone)).size,
    schemes: counted.length,
    activeSchemes: counted.filter((p) => surveyed.has(p.id)).length,
    villagesOnly: schemesOnly.length === 0 && projects.length > 0,
    surveys: inPeriod.length,
    change,
    added,
    divided,
    joined,
    failedFiles: projects.reduce((n, p) => n + p.failedFiles, 0),
    activeSurveyors: new Set(inPeriod.map((s) => s.user)).size,
    registeredSurveyors: new Set(
      data.registered
        .filter((r) => r.level === 1 || projects.some((p) => r.node === p.zone || r.node === p.id))
        .map((r) => r.user),
    ).size,
    statuses: {
      submitted: ofStatus('submitted').length,
      returned: ofStatus('returned').length,
      approved: ofStatus('approved').length,
      rejected: ofStatus('rejected').length,
    },
    spark: {
      surveys: perDay(inPeriod),
      surveyors: periodDays.map((start) => new Set(onDay(inPeriod, start).map((s) => s.user)).size),
      approved: perDay(ofStatus('approved')),
      submitted: perDay(ofStatus('submitted')),
      rejected: perDay(ofStatus('rejected')),
    },
  };

  const zoneRows: ZoneRow[] = data.zones
    .filter((z) => inZone.some((p) => p.zone === z.id))
    .flatMap((z) => {
      const own = inZone.filter((p) => p.zone === z.id);
      const features = own.reduce((n, p) => n + p.features, 0);
      const zoneDone = own.reduce((n, p) => n + doneOf(p), 0);
      return [
        {
          zone: z.id,
          project: null,
          name: z.name,
          features,
          done: zoneDone,
          pending: features - zoneDone,
          pct: percent(zoneDone, features),
        },
        ...own.map((p) => ({
          zone: z.id,
          project: p.id,
          name: p.name,
          features: p.features,
          done: doneOf(p),
          pending: p.features - doneOf(p),
          pct: percent(doneOf(p), p.features),
        })),
      ];
    });

  const mapSchemes = filters.project === 'all' ? inZone : projects;
  // More surveyed areas than the scheme has (its files changed): the newest ones are shown.
  const mapAll: MapSurvey[] = mapSchemes.flatMap((p) =>
    areasOf(p)
      .slice(Math.max(0, areasOf(p).length - p.features))
      .map((s) => ({ id: s.id, scheme: p.id, status: s.status, lon: s.lon, lat: s.lat })),
  );
  const mapSurveys = mapAll.filter((s) => !filters.status || s.status === filters.status);
  // Not-surveyed areas are counted from every status, so picking one status does not inflate them.
  const mapDone = mapSurveys.length;
  const mapNotSurveyed = mapSchemes.reduce((n, p) => n + p.features, 0) - mapAll.length;

  // The date chart follows only the period: every survey the person sees, whatever zone or scheme is chosen.
  const picked = data.surveys.filter((s) => !filters.status || s.status === filters.status);
  const datedSurveys = picked.filter((s) => s.t >= today - (days - 1) * DAY);
  const daily: ChartBar[] = periodDays.map((start, i) => {
    const n = onDay(datedSurveys, start).length;
    return {
      count: n,
      label: days <= 7 || i % 5 === 0 || i === days - 1 ? formatDay(start) : '',
      tip: t(n === 1 ? '{0}: 1 survey' : '{0}: {1} surveys', formatDate(start), n),
    };
  });
  const weekly: ChartBar[] = Array.from({ length: CHART_WEEKS }, (_, i) => {
    const end = today + DAY - (CHART_WEEKS - 1 - i) * 7 * DAY;
    const start = end - 7 * DAY;
    const n = picked.filter((s) => s.t >= start && s.t < end).length;
    return {
      count: n,
      label: formatDay(start),
      tip: t(
        n === 1 ? 'Week from {0}: 1 survey' : 'Week from {0}: {1} surveys',
        formatDate(start),
        n,
      ),
    };
  });

  const waitingSince = inPeriod.filter((s) => s.status === 'submitted').map((s) => s.t);
  const projectOf = new Map(data.projects.map((p) => [p.id, p]));
  const zoneName = new Map(data.zones.map((z) => [z.id, z.name]));
  const placeOf = (own: Survey[]): string => {
    const counts = new Map<string, number>();
    for (const s of own) counts.set(s.project, (counts.get(s.project) ?? 0) + 1);
    const top = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
    const p = top === undefined ? undefined : projectOf.get(top);
    return p ? `${zoneName.get(p.zone) ?? ''} · ${p.name}` : '';
  };

  const team: TeamRow[] = data.surveyors
    .map((u) => {
      const own = inPeriod.filter((s) => s.user === u.id);
      const lastT = own.length ? Math.max(...own.map((s) => s.t)) : 0;
      const approved = own.filter((s) => s.status === 'approved').length;
      return {
        name: u.name,
        place: placeOf(own),
        total: own.length,
        approved,
        pct: percent(approved, own.length),
        returned: own.filter((s) => s.status === 'returned').length,
        rejected: own.filter((s) => s.status === 'rejected').length,
        lastT,
        last: lastT ? formatDate(lastT) : '',
      };
    })
    .filter((u) => u.total > 0);

  const projectName = (id: string): string => data.projects.find((p) => p.id === id)?.name ?? '';
  const zoneLabel =
    filters.zone === 'all'
      ? t('all zones')
      : (data.zones.find((z) => z.id === filters.zone)?.name ?? '');

  return {
    scope: t(
      'Zone-wise survey monitoring for {0}.',
      `${zoneLabel}${filters.project === 'all' ? '' : `, ${projectName(filters.project)}`}`,
    ),
    cards,
    total,
    done,
    pending,
    pct,
    zoneRows,
    schemeRows: zoneRows.flatMap((row) =>
      row.project === null ? [] : [{ ...row, zoneName: zoneName.get(row.zone) ?? '' }],
    ),
    mapSchemes,
    mapSurveys,
    mapLabel: t(
      'Map of {0} surveyed areas, coloured by status, and {1} areas not yet surveyed.',
      mapDone,
      mapNotSurveyed,
    ),
    chart: { daily, weekly },
    oldestWaiting: waitingSince.length ? formatDate(Math.min(...waitingSince)) : '',
    team,
  };
}

export function sortTeam(rows: TeamRow[], sort: { key: TeamKey; dir: 'asc' | 'desc' }): TeamRow[] {
  const direction = sort.dir === 'asc' ? 1 : -1;
  const value = (row: TeamRow): string | number =>
    sort.key === 'last' ? row.lastT : row[sort.key];
  return [...rows].sort(
    (a, b) => (value(a) < value(b) ? -1 : value(a) > value(b) ? 1 : 0) * direction,
  );
}
