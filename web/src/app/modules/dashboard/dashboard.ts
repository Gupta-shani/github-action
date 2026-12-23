import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { CardLink } from './card-link';
import { CountLine } from './count-line';
import { PageHead } from '../../shared/components/page-head';
import { SparkLine } from './spark-line';
import { SurveyMap } from './survey-map';
import {
  CHART_WEEKS,
  type Filters,
  STATUS_COLOR,
  STATUS_LABEL,
  type Status,
  type TeamKey,
  buildDashboard,
  projectOptions,
  sortTeam,
  zoneOptions,
} from './dashboard.model';
import {
  DASHBOARD_SURVEY_LIMIT,
  type DashboardData,
  DashboardService,
} from './services/dashboard.service';
import { errorMessage } from '../../core/api-error';
import { AuthService } from '../../core/services/auth.service';
import { type Key, t } from '../../core/i18n';
import { initials } from '../../shared/initials';

/** Rows the surveyor table and the scheme list show before "View all". */
const TEAM_ROWS = 5;
const SCHEME_ROWS = 6;

const startOfUtcDay = (t: number): number => t - (t % 86_400_000);
/**
 * The model counts whole days and prints times in UTC. Moving every time by this browser's offset makes those
 * days and times the local ones (India: a survey at 02:00 belongs to today, not yesterday; times read as on other pages).
 */
const localOffset = (t: number): number => -new Date(t).getTimezoneOffset() * 60_000;
const toLocal = (data: DashboardData): DashboardData => ({
  ...data,
  surveys: data.surveys.map((survey) => ({ ...survey, t: survey.t + localOffset(survey.t) })),
});

@Component({
  selector: 'app-dashboard',
  imports: [PageHead, CardLink, CountLine, SparkLine, SurveyMap],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.css',
})
export class Dashboard {
  protected readonly t = t;
  protected readonly initials = initials;
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  private readonly service = inject(DashboardService);
  /** Links show only for pages the role may open. */
  protected readonly can = this.auth.can;
  /** Good morning / afternoon / evening, with the signed-in person's name. */
  protected readonly greeting = computed(() => {
    const hour = new Date().getHours();
    const name = this.auth.session()?.user.fullName ?? '';
    if (hour < 12) return t('Good morning, {0}', name);
    if (hour < 17) return t('Good afternoon, {0}', name);
    return t('Good evening, {0}', name);
  });
  /** Empty until the API has answered. */
  protected readonly data = signal<DashboardData>({
    zones: [],
    projects: [],
    surveyors: [],
    registered: [],
    surveys: [],
    truncated: false,
  });
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  /** When the figures were last read from the API (hh:mm), for "Updated". */
  protected readonly updatedAt = signal('');

  protected readonly filters = signal<Filters>({ zone: 'all', project: 'all', days: 30 });
  protected readonly sort = signal<{ key: TeamKey; dir: 'asc' | 'desc' }>({
    key: 'total',
    dir: 'desc',
  });
  /** Times moved to local once per answer, not on every filter change. */
  private readonly localData = computed(() => toLocal(this.data()));
  /** Today is read on each build, so a page left open past midnight counts the new day at the next change. */
  protected readonly view = computed(() =>
    buildDashboard(
      this.localData(),
      this.filters(),
      startOfUtcDay(Date.now() + localOffset(Date.now())),
    ),
  );
  protected readonly zoneOptions = computed(() => zoneOptions(this.data()));
  protected readonly projectOptions = computed(() =>
    projectOptions(this.data(), this.filters().zone),
  );

  /** The surveyor table shows the first rows until "View all" is pressed. */
  protected readonly teamAll = signal(false);
  protected readonly team = computed(() => sortTeam(this.view().team, this.sort()));
  protected readonly teamShown = computed(() =>
    this.teamAll() ? this.team() : this.team().slice(0, TEAM_ROWS),
  );
  protected readonly teamColumns: { key: TeamKey; label: Key; num?: boolean }[] = [
    { key: 'name', label: 'Surveyor' },
    { key: 'total', label: 'Surveys', num: true },
    { key: 'approved', label: 'Approved', num: true },
    { key: 'pct', label: 'Progress' },
    { key: 'last', label: 'Last survey' },
  ];

  /** The date chart: a bar per day of the period, or per week of the last weeks. */
  protected readonly chartMode = signal<'daily' | 'weekly'>('daily');
  protected readonly chartWeeks = CHART_WEEKS;
  protected readonly chart = computed(() => {
    const bars = this.view().chart[this.chartMode()];
    const counts = bars.map((bar) => bar.count);
    const total = counts.reduce((a, b) => a + b, 0);
    return {
      bars,
      total,
      peak: Math.max(0, ...counts),
      average: bars.length ? Math.round((total / bars.length) * 10) / 10 : 0,
    };
  });

  /** The scheme list: highest completion first, lowest first, or by name; the first rows until "View all". */
  protected readonly schemeSort = signal<'desc' | 'asc' | 'name'>('desc');
  protected readonly schemesAll = signal(false);
  protected readonly schemes = computed(() => {
    const order = this.schemeSort();
    const rows = [...this.view().schemeRows].sort((a, b) =>
      order === 'name'
        ? a.name.localeCompare(b.name)
        : order === 'asc'
          ? a.pct - b.pct || a.name.localeCompare(b.name)
          : b.pct - a.pct || a.name.localeCompare(b.name),
    );
    return this.schemesAll() ? rows : rows.slice(0, SCHEME_ROWS);
  });

  protected readonly schemeOrders: { value: 'desc' | 'asc' | 'name'; label: Key; title: Key }[] = [
    { value: 'desc', label: 'High', title: 'Highest first' },
    { value: 'asc', label: 'Low', title: 'Lowest first' },
    { value: 'name', label: 'A–Z', title: 'Name A–Z' },
  ];

  /** The ring's arc or legend row the pointer is on: the middle of the ring then names that status. */
  protected readonly pipeHover = signal<Status | null>(null);
  protected readonly pickedStatus = computed(() => this.filters().status || '');

  /** A status picked on the ring narrows the date chart and the map to it; the same one again clears it. */
  protected pickStatus(status: Status): void {
    this.filters.update((f) => ({ ...f, status: f.status === status ? '' : status }));
  }

  /** Where the period's surveys stand: a ring of the four statuses (each arc starts where the one before ends). */
  protected readonly pipeline = computed(() => {
    const statuses = this.view().cards.statuses;
    const order: Status[] = ['approved', 'submitted', 'returned', 'rejected'];
    const total = order.reduce((sum, status) => sum + statuses[status], 0);
    let offset = 0;
    const rows = order.map((status) => {
      const count = statuses[status];
      const pct = total ? (count / total) * 100 : 0;
      const row = {
        status,
        count,
        pct,
        offset,
        share: this.share(count, total),
        label: status === 'submitted' ? 'Waiting for review' : STATUS_LABEL[status],
        color: STATUS_COLOR[status],
      };
      offset += pct;
      return row;
    });
    const waiting = this.view().oldestWaiting;
    const hovered = rows.find((row) => row.status === this.pipeHover());
    return {
      total,
      rows,
      reviewed: total - statuses.submitted,
      oldest: waiting,
      center: hovered
        ? { value: hovered.count, label: hovered.label }
        : { value: total, label: 'surveys' },
    };
  });

  protected readonly surveyLimit = DASHBOARD_SURVEY_LIMIT;
  protected readonly teamRows = TEAM_ROWS;
  protected readonly schemeRows = SCHEME_ROWS;

  constructor() {
    void this.load();
  }

  /** Reads the figures from the API: on opening, and again with Sync. */
  protected async load(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      this.data.set(await this.service.load());
      this.updatedAt.set(new Date().toTimeString().slice(0, 5));
    } catch (error: unknown) {
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    } finally {
      this.loading.set(false);
    }
  }

  protected setZone(zone: string): void {
    this.filters.update((f) => ({ ...f, zone, project: 'all' }));
  }

  /** Narrows the dashboard to one scheme (from the list or the map); the same scheme again shows all of them. */
  protected pickScheme(project: string): void {
    this.filters.update((f) => ({ ...f, project: f.project === project ? 'all' : project }));
  }

  protected setProject(project: string): void {
    this.filters.update((f) => ({ ...f, project }));
  }

  protected setDays(days: string): void {
    this.filters.update((f) => ({ ...f, days: days === '7' ? 7 : 30 }));
  }

  /** Same column again flips the direction; a new column starts from the highest value. */
  protected sortBy(key: TeamKey): void {
    this.sort.update((s) => ({ key, dir: s.key === key && s.dir === 'desc' ? 'asc' : 'desc' }));
  }

  protected ariaSort(key: TeamKey): 'ascending' | 'descending' | 'none' {
    const { key: current, dir } = this.sort();
    return current !== key ? 'none' : dir === 'asc' ? 'ascending' : 'descending';
  }

  protected arrow(key: TeamKey): string {
    const { key: current, dir } = this.sort();
    return current !== key ? '' : dir === 'asc' ? ' ↑' : ' ↓';
  }

  /** A part of a whole in %, rounded down, as everywhere on the dashboard. */
  protected share(part: number, whole: number): number {
    return whole ? Math.min(100, Math.floor((part / whole) * 100)) : 0;
  }

  protected go(link: string[]): void {
    void this.router.navigate(link);
  }
}
