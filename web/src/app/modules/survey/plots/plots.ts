import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { apiErrorMessage, errorMessage } from '../../../core/api-error';
import { AuthService } from '../../../core/services/auth.service';
import { t } from '../../../core/i18n';
import {
  type ChangedPlotRow,
  type PendingPlotRow,
  type PlaceKind,
  type PlotListFilters,
  type PlotListPage,
  type PlotTab,
  type SurveyedPlotRow,
  SurveyService,
} from '../../../core/services/survey.service';
import { dayBound } from '../survey-labels';
import { saveFile } from '../../../shared/save-file';
import { Pager } from '../../../shared/components/pager';
import { ServerPaging } from '../../../shared/paging';
import { ListState } from '../../../shared/components/list-state';

/** Why a plot is on the not-surveyed tab, in words (each has its Hindi in hi.ts). */
const PENDING_LABEL = {
  SUBMITTED: 'Survey waiting for review',
  RETURNED: 'Returned to the surveyor',
  REJECTED: 'Survey rejected',
} as const;

type Filters = Omit<PlotListFilters, 'q' | 'page' | 'pageSize'>;
/** The filters that pick a place: each side (schemes, villages) has its own. */
type PlaceFilters = Pick<Filters, 'zoneCd' | 'schemeCd' | 'villageCd' | 'layerId'>;

/**
 * Every plot with an approved survey (one row per plot), every plot not surveyed yet, and the plots cut, joined or added:
 * for schemes' files or, on the other side of the switch, villages' own files. The two cover the same ground, so they are
 * never listed or counted together. The side is in the address (?kind=village).
 */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-surveyed-plots',
  imports: [PageHead, ListState, DecimalPipe, RouterLink, Pager],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './plots.html',
})
export class SurveyedPlots {
  protected readonly t = t;
  protected readonly day = dayBound;
  private readonly api = inject(SurveyService);
  private readonly router = inject(Router);
  protected readonly canExport = inject(AuthService).can('survey.EXPORT');
  protected readonly page = signal<PlotListPage<
    SurveyedPlotRow | PendingPlotRow | ChangedPlotRow
  > | null>(null);
  protected readonly error = signal('');
  protected readonly downloading = signal(false);
  protected readonly filters = signal<Filters>({
    tab: 'surveyed',
    kind:
      inject(ActivatedRoute).snapshot.queryParamMap.get('kind') === 'village'
        ? 'village'
        : 'scheme',
  });
  protected readonly kinds = ['scheme', 'village'] as const;
  /** The place filters of the side not shown, kept for when the person comes back to it. */
  private readonly otherSide: Partial<Record<PlaceKind, PlaceFilters>> = {};
  /** The first answer may move a person who sees only villages' files to that side. */
  private sideChecked = false;
  /** The switch shows only to someone who sees files of both kinds. */
  protected readonly bothKinds = computed(() => {
    const kinds = this.page()?.kinds;
    return !!kinds && kinds.scheme !== null && kinds.village !== null;
  });
  protected readonly village = computed(() => this.filters().kind === 'village');
  /** Page, page size and the words searched: the server pages and searches. */
  protected readonly paging = new ServerPaging(() => void this.load());
  /** The load asked for last, and the one whose answer is shown. Until they meet, no rows are shown: never another tab's. */
  private readonly asked = signal(0);
  private readonly answered = signal(-1);
  protected readonly loading = computed(() => this.asked() !== this.answered());
  private readonly rows = computed(() => (this.loading() ? [] : (this.page()?.rows ?? [])));
  /** The schemes of the chosen zone (all when none is chosen); on the villages side, the schemes the villages lie in. */
  protected readonly schemes = computed(() => {
    const zoneCd = this.filters().zoneCd;
    return (this.page()?.schemes ?? []).filter(
      (scheme) => zoneCd === undefined || scheme.zoneCd === zoneCd,
    );
  });
  /** The villages side: the villages lying in the chosen scheme, or in a scheme of the chosen zone. */
  protected readonly villages = computed(() => {
    const scheme = this.filters().schemeCd;
    const inZone = new Set(this.schemes().map((one) => one.schemeCd));
    return (this.page()?.villages ?? []).filter((village) =>
      village.schemeCds.some((cd) => (scheme === undefined ? inZone.has(cd) : cd === scheme)),
    );
  });
  /** The files of the chosen village or scheme, or of the villages or schemes shown. */
  protected readonly files = computed(() => {
    const { schemeCd, villageCd } = this.filters();
    const place = this.village() ? villageCd : schemeCd;
    const shown = new Set(
      this.village()
        ? this.villages().map((one) => one.villageCd)
        : this.schemes().map((one) => one.schemeCd),
    );
    return (this.page()?.files ?? []).filter((file) =>
      place === undefined ? shown.has(file.schemeCd) : file.schemeCd === place,
    );
  });
  /** How far the survey of the chosen files has got, as a whole percent (rounded down: 100 only when all are done). */
  protected readonly percent = computed(() => {
    const progress = this.page()?.progress;
    return progress && progress.total > 0
      ? Math.floor((progress.surveyed / progress.total) * 100)
      : null;
  });
  protected readonly surveyedRows = computed(() =>
    this.filters().tab === 'surveyed' ? (this.rows() as SurveyedPlotRow[]) : [],
  );
  protected readonly pendingRows = computed(() =>
    this.filters().tab === 'pending' ? (this.rows() as PendingPlotRow[]) : [],
  );

  protected readonly changedRows = computed(() =>
    this.filters().tab === 'changed' ? (this.rows() as ChangedPlotRow[]) : [],
  );
  protected readonly tabs = ['surveyed', 'pending', 'changed'] as const;

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.error.set('');
    const call = this.paging.begin();
    this.asked.set(call);
    try {
      const page = await this.api.plotList({ ...this.filters(), ...this.paging.pageQuery() });
      // An answer to an older request (another tab, filter, page or search) is dropped: the newer one draws the page.
      if (!this.paging.latest(call) || this.paging.settle(page.total)) return;
      this.page.set(page);
      this.answered.set(call);
      if (!this.sideChecked) {
        this.sideChecked = true;
        const other = this.village() ? 'scheme' : 'village';
        if (page.kinds[this.filters().kind] === null && page.kinds[other] !== null)
          this.showKind(other);
      }
    } catch (error) {
      if (!this.paging.latest(call)) return;
      this.page.update((page) => page && { ...page, rows: [], total: 0 });
      this.paging.settle(0);
      this.answered.set(call);
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }

  /** The date boxes show on the surveyed tab only, so a tab switch also clears what they held. */
  protected showTab(tab: PlotTab): void {
    if (tab !== this.filters().tab) this.filter({ tab, from: undefined, to: undefined });
  }

  /**
   * Schemes or villages: the tab, dates and search stay; each side gets back the place it had (zone, scheme, village on the
   * villages side, and file). The address keeps the side, so Back, refresh and a shared link come back to it.
   */
  protected showKind(kind: PlaceKind): void {
    const { zoneCd, schemeCd, villageCd, layerId, ...rest } = this.filters();
    if (kind === rest.kind) return;
    this.otherSide[rest.kind] = { zoneCd, schemeCd, villageCd, layerId };
    this.filters.set({ ...rest, ...this.otherSide[kind], kind });
    void this.router.navigate([], {
      queryParams: { kind: kind === 'village' ? 'village' : null },
      replaceUrl: true,
    });
    this.paging.restart();
  }

  protected kindName(kind: PlaceKind): string {
    return kind === 'village' ? t('Villages') : t('Schemes');
  }

  protected tabName(tab: PlotTab): string {
    return tab === 'surveyed'
      ? t('Surveyed')
      : tab === 'changed'
        ? t('Split, merged or new plots')
        : t('Not surveyed');
  }

  /** What the survey did, as one plain sentence (each has its Hindi in hi.ts). */
  protected changeLabel(row: ChangedPlotRow): string {
    const no = row.plotNo ?? (row.featureId === null ? '–' : '#' + row.featureId);
    switch (row.kind) {
      case 'NEW_PLOT':
        return t('New plot {0} added', no);
      case 'SPLIT':
        return t('Plot {0} cut. New parts: {1}', no, row.parts?.join(', ') ?? '–');
      case 'MERGE':
        return t(
          'Plots {0} merged into plot {1}',
          row.joined?.map((plot) => plot.plotNo ?? '#' + plot.featureId).join(', ') ?? '–',
          no,
        );
    }
  }

  /** Where the survey is: approved plots are on the map, others wait or were sent back. */
  protected changeState(row: ChangedPlotRow): string {
    return row.status === 'APPROVED'
      ? t('Done')
      : row.status === 'SUBMITTED'
        ? t('Survey waiting for review')
        : t('Returned to the surveyor');
  }

  /** How a surveyed plot was made by a survey, when it was not from the file. */
  protected madeLabel(row: SurveyedPlotRow): string | null {
    switch (row.madeBy) {
      case 'NEW_PLOT':
        return t('New plot added');
      case 'SPLIT':
        return t('Cut from plot {0}', row.parentNo ?? '–');
      case 'MERGE':
        return t('Made by merging other plots');
      default:
        return null;
    }
  }

  /**
   * A filter change starts again at page 1; a zone change clears the scheme, village and file, a scheme change the village
   * and file, a village change the file.
   */
  protected filter(change: Partial<Filters>): void {
    this.filters.update((filters) => {
      const next = { ...filters, ...change };
      if ('zoneCd' in change) next.schemeCd = undefined;
      if ('zoneCd' in change || 'schemeCd' in change) next.villageCd = undefined;
      if ('zoneCd' in change || 'schemeCd' in change || 'villageCd' in change)
        next.layerId = undefined;
      return next;
    });
    this.paging.restart();
  }

  /** A select's value as a number, or none for "all". */
  protected code(value: string): number | undefined {
    return value === '' ? undefined : Number(value);
  }

  protected pendingLabel(row: PendingPlotRow): string {
    const waiting =
      row.plotStatus && row.plotStatus !== 'APPROVED' ? PENDING_LABEL[row.plotStatus] : null;
    if (waiting) return t.any(waiting);
    return row.subPlot
      ? t('Sub-plot of {0}, not surveyed', row.parentNo ?? '–')
      : t('Not surveyed');
  }

  protected async download(): Promise<void> {
    this.downloading.set(true);
    try {
      const q = this.paging.q();
      const filters = { ...this.filters(), ...(q ? { q } : {}) };
      const side = filters.kind === 'village' ? '-villages' : '';
      const name =
        filters.tab === 'surveyed' ? `surveyed-data${side}.xlsx` : `plots-not-surveyed${side}.csv`;
      saveFile(await this.api.plotListFile(filters), name);
    } catch (error) {
      this.error.set(await apiErrorMessage(error, 'Your session has ended. Sign in again.'));
    } finally {
      this.downloading.set(false);
    }
  }
}
