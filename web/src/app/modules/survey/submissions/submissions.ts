import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../../../core/api-error';
import { AuthService } from '../../../core/services/auth.service';
import { t } from '../../../core/i18n';
import {
  type SubmissionFilters,
  type SubmissionRow,
  type SubmissionStatus,
  SurveyService,
} from '../../../core/services/survey.service';
import { FLAG_LABEL, STATUS_LABEL, STATUS_PILL } from '../survey-labels';
import { Pager } from '../../../shared/components/pager';
import { SurveyPlace } from '../../../shared/components/survey-place';
import { ServerPaging } from '../../../shared/paging';
import { ListState } from '../../../shared/components/list-state';

/** Surveys from the app and the web, newest first: the checker's list (what waits for them) and everyone's history. */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-submissions',
  imports: [PageHead, ListState, DatePipe, RouterLink, Pager, SurveyPlace],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './submissions.html',
})
export class Submissions {
  protected readonly t = t;

  /** The plot a survey was about: the plot, a new plot, the plot divided, or the plot a join made. */
  protected plotTitle(row: SubmissionRow): string {
    const no = row.plotNo ?? String(row.featureId ?? '');
    switch (row.kind) {
      case 'NEW_PLOT':
        return t('New plot {0}', no);
      case 'SPLIT':
        return t('Plot {0} split', no);
      case 'MERGE':
        return t('Merged plot {0}', no);
      default:
        return t('Plot {0}', no);
    }
  }
  private readonly api = inject(SurveyService);
  /** A checker opens on what waits for them; anyone else (a surveyor) on their own surveys. */
  protected readonly canReview = inject(AuthService).can('survey.APPROVE');
  protected readonly statusLabel = STATUS_LABEL;
  protected readonly statusPill = STATUS_PILL;
  protected readonly flagLabel = FLAG_LABEL;
  protected readonly flags = Object.keys(FLAG_LABEL);
  protected readonly statuses = Object.keys(STATUS_LABEL) as SubmissionStatus[];
  /** The page on view; null until the first one arrives. */
  protected readonly rows = signal<SubmissionRow[] | null>(null);
  protected readonly error = signal('');
  protected readonly filters = signal<Omit<SubmissionFilters, 'q' | 'page' | 'pageSize'>>({
    toReview: this.canReview,
    mine: !this.canReview,
  });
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
      const page = await this.api.submissions({ ...this.filters(), ...this.paging.pageQuery() });
      if (this.paging.latest(call) && !this.paging.settle(page.total)) this.rows.set(page.rows);
    } catch (error) {
      if (!this.paging.latest(call)) return;
      this.rows.set([]);
      this.paging.settle(0);
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }

  /** Any filter change starts again at page 1. */
  protected filter(change: Partial<SubmissionFilters>): void {
    this.filters.update((filters) => ({ ...filters, ...change }));
    this.paging.restart();
  }

  /** Schemes' files, villages' own files, or both. */
  protected pickKind(kind: string): void {
    this.filter({ kind: kind === 'scheme' || kind === 'village' ? kind : undefined });
  }

  /** "Waiting for my review" means status waiting: a status picked before no longer applies. */
  protected pickShow(show: string, status: HTMLSelectElement): void {
    const toReview = show === 'review';
    if (toReview) status.value = '';
    this.filter({ toReview, mine: show === 'mine', ...(toReview ? { status: '' as const } : {}) });
  }

  /** Any other status than waiting cannot be "waiting for my review": the list then shows all surveys of that status. */
  protected pickStatus(status: string, show: HTMLSelectElement): void {
    const leavesReview =
      this.filters().toReview === true && status !== '' && status !== 'SUBMITTED';
    if (leavesReview) show.value = 'all';
    this.filter({
      status: status as SubmissionStatus | '',
      ...(leavesReview ? { toReview: false } : {}),
    });
  }
}
