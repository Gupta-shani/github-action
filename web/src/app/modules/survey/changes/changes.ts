import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { apiErrorMessage, errorMessage } from '../../../core/api-error';
import { AuthService } from '../../../core/services/auth.service';
import { t } from '../../../core/i18n';
import {
  type ChangeRow,
  type SubmissionFilters,
  type SubmissionStatus,
  SurveyService,
} from '../../../core/services/survey.service';
import { dayBound, FLAG_LABEL, shownValue, STATUS_LABEL, STATUS_PILL } from '../survey-labels';
import { saveFile } from '../../../shared/save-file';
import { Pager } from '../../../shared/components/pager';
import { SurveyPlace } from '../../../shared/components/survey-place';
import { ServerPaging } from '../../../shared/paging';
import { ListState } from '../../../shared/components/list-state';

/** One row per changed field, with who, when, where and how it was reviewed; downloadable as CSV. */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-survey-changes',
  imports: [PageHead, ListState, DatePipe, DecimalPipe, RouterLink, Pager, SurveyPlace],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './changes.html',
})
export class Changes {
  protected readonly t = t;
  protected readonly day = dayBound;
  private readonly api = inject(SurveyService);
  protected readonly canExport = inject(AuthService).can('survey.EXPORT');
  protected readonly statusLabel = STATUS_LABEL;
  protected readonly statusPill = STATUS_PILL;
  protected readonly flagLabel = FLAG_LABEL;
  protected readonly flags = Object.keys(FLAG_LABEL);
  protected readonly statuses = Object.keys(STATUS_LABEL) as SubmissionStatus[];
  protected readonly shown = shownValue;
  /** The page on view; null until the first one arrives. */
  protected readonly rows = signal<ChangeRow[] | null>(null);
  protected readonly error = signal('');
  protected readonly downloading = signal(false);
  protected readonly filters = signal<Omit<SubmissionFilters, 'q' | 'page' | 'pageSize'>>({});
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
      const page = await this.api.changes({ ...this.filters(), ...this.paging.pageQuery() });
      if (this.paging.latest(call) && !this.paging.settle(page.total)) this.rows.set(page.rows);
    } catch (error) {
      if (!this.paging.latest(call)) return;
      this.rows.set([]);
      this.paging.settle(0);
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }

  protected filter(change: Partial<SubmissionFilters>): void {
    this.filters.update((filters) => ({ ...filters, ...change }));
    this.paging.restart();
  }

  protected async download(): Promise<void> {
    this.downloading.set(true);
    try {
      const q = this.paging.q();
      saveFile(
        await this.api.changesCsv({ ...this.filters(), ...(q ? { q } : {}) }),
        'survey-changes.csv',
      );
    } catch (error) {
      this.error.set(await apiErrorMessage(error, 'Your session has ended. Sign in again.'));
    } finally {
      this.downloading.set(false);
    }
  }
}
