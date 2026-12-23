import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { apiErrorMessage, errorMessage } from '../../../core/api-error';
import { AuthService } from '../../../core/services/auth.service';
import { t } from '../../../core/i18n';
import {
  type PlotChange,
  type PlotChangeFilters,
  type PlotChangeRow,
  type SubmissionStatus,
  SurveyService,
} from '../../../core/services/survey.service';
import { dayBound, PLOT_CHANGE_LABEL, STATUS_LABEL, STATUS_PILL } from '../survey-labels';
import { saveFile } from '../../../shared/save-file';
import { Pager } from '../../../shared/components/pager';
import { SurveyPlace } from '../../../shared/components/survey-place';
import { ServerPaging } from '../../../shared/paging';
import { ListState } from '../../../shared/components/list-state';

/** Every plot a surveyor added, divided or joined, before and after, so an admin can check them in one place. */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-plot-changes',
  imports: [PageHead, ListState, DatePipe, DecimalPipe, RouterLink, Pager, SurveyPlace],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './plot-changes.html',
})
export class PlotChanges {
  protected readonly t = t;
  protected readonly day = dayBound;
  private readonly api = inject(SurveyService);
  protected readonly canExport = inject(AuthService).can('survey.EXPORT');
  protected readonly changeLabel = PLOT_CHANGE_LABEL;
  protected readonly changes = Object.keys(PLOT_CHANGE_LABEL) as PlotChange[];
  protected readonly statusLabel = STATUS_LABEL;
  protected readonly statusPill = STATUS_PILL;
  protected readonly statuses = Object.keys(STATUS_LABEL) as SubmissionStatus[];
  /** The page on view; null until the first one arrives. */
  protected readonly rows = signal<PlotChangeRow[] | null>(null);
  protected readonly error = signal('');
  protected readonly downloading = signal(false);
  protected readonly filters = signal<Omit<PlotChangeFilters, 'q' | 'page' | 'pageSize'>>({});
  /** Page, page size and the words searched: the server pages and searches. */
  protected readonly paging = new ServerPaging(() => void this.load());

  constructor() {
    void this.load();
  }

  /** Only the answer of the latest load is shown: a slow early one never covers a newer filter, page or search. */
  protected async load(): Promise<void> {
    const call = this.paging.begin();
    this.error.set('');
    try {
      const page = await this.api.plotChanges({ ...this.filters(), ...this.paging.pageQuery() });
      if (this.paging.latest(call) && !this.paging.settle(page.total)) this.rows.set(page.rows);
    } catch (error) {
      if (!this.paging.latest(call)) return;
      this.rows.set([]);
      this.paging.settle(0);
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }

  protected filter(change: Partial<PlotChangeFilters>): void {
    this.filters.update((filters) => ({ ...filters, ...change }));
    this.paging.restart();
  }

  protected async download(): Promise<void> {
    this.downloading.set(true);
    try {
      const q = this.paging.q();
      saveFile(
        await this.api.plotChangesCsv({ ...this.filters(), ...(q ? { q } : {}) }),
        'survey-plot-changes.csv',
      );
    } catch (error) {
      this.error.set(await apiErrorMessage(error, 'Your session has ended. Sign in again.'));
    } finally {
      this.downloading.set(false);
    }
  }
}
