import { DatePipe, JsonPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../../../core/api-error';
import { t } from '../../../core/i18n';
import { type LogRow, SurveyService } from '../../../core/services/survey.service';
import { CHANNEL_LABEL, EVENT_LABEL } from '../survey-labels';
import { Pager } from '../../../shared/components/pager';
import { ServerPaging } from '../../../shared/paging';
import { ListState } from '../../../shared/components/list-state';

/** survey.log: every survey event, kept for ever and never changed. Read-only. */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-survey-log',
  imports: [PageHead, ListState, DatePipe, JsonPipe, RouterLink, Pager],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './survey-log.html',
})
export class SurveyLog {
  protected readonly t = t;
  private readonly api = inject(SurveyService);
  protected readonly eventLabel = EVENT_LABEL;
  protected readonly channelLabel = CHANNEL_LABEL;
  protected readonly events = Object.keys(EVENT_LABEL);
  /** The page on view; null until the first one arrives. */
  protected readonly rows = signal<LogRow[] | null>(null);
  /** Page, page size and the words searched: the server pages and searches. */
  protected readonly paging = new ServerPaging(() => void this.load());
  protected readonly error = signal('');
  protected readonly event = signal('');
  protected readonly open = signal<number | null>(null);

  constructor() {
    void this.load();
  }

  /** Only the answer of the latest load is shown: a slow early one never covers a newer filter, page or search. */
  protected async load(): Promise<void> {
    const call = this.paging.begin();
    this.error.set('');
    try {
      const page = await this.api.log({
        event: this.event() || undefined,
        ...this.paging.pageQuery(),
      });
      if (this.paging.latest(call) && !this.paging.settle(page.total)) this.rows.set(page.rows);
    } catch (error) {
      if (!this.paging.latest(call)) return;
      this.rows.set([]);
      this.paging.settle(0);
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }

  protected pick(event: string): void {
    this.event.set(event);
    this.paging.restart();
  }

  protected hasDetail(row: LogRow): boolean {
    return Object.keys(row.detail ?? {}).length > 0;
  }
}
