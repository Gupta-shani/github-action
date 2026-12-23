import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { errorMessage } from '../../../core/api-error';
import { t } from '../../../core/i18n';
import { type ActivityRow, SurveyService } from '../../../core/services/survey.service';
import { Pager } from '../../../shared/components/pager';
import { ServerPaging } from '../../../shared/paging';
import { ListState } from '../../../shared/components/list-state';

const DAY_MS = 86_400_000;
/** A date box value (YYYY-MM-DD) for a day in the browser's own time: toISOString would give the UTC day, a day early in the morning in India. */
export const dayValue = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** Each surveyor's day: first sign-in, last seen, surveys sent, warnings, and how they were reviewed. */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-survey-activity',
  imports: [PageHead, ListState, DatePipe, Pager],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './activity.html',
})
export class Activity {
  protected readonly t = t;
  private readonly api = inject(SurveyService);
  protected readonly from = signal(dayValue(new Date(Date.now() - 6 * DAY_MS)));
  protected readonly to = signal(dayValue(new Date()));
  /** The page on view; null while it loads. */
  protected readonly rows = signal<ActivityRow[] | null>(null);
  protected readonly error = signal('');
  /** Page, page size and the surveyor's name: the server pages and searches. */
  protected readonly paging = new ServerPaging(() => void this.load());

  constructor() {
    void this.load();
  }

  /** Only the answer of the latest load is shown: a slow early one never covers a newer period, page or search. */
  protected async load(): Promise<void> {
    const call = this.paging.begin();
    this.error.set('');
    this.rows.set(null);
    try {
      const end = new Date(`${this.to()}T00:00:00`);
      end.setDate(end.getDate() + 1);
      const page = await this.api.activity(
        new Date(`${this.from()}T00:00:00`).toISOString(),
        end.toISOString(),
        this.paging.pageQuery(),
      );
      if (this.paging.latest(call) && !this.paging.settle(page.total)) this.rows.set(page.rows);
    } catch (error) {
      if (!this.paging.latest(call)) return;
      this.rows.set([]);
      this.paging.settle(0);
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }

  protected period(from: string, to: string): void {
    if (!from || !to) return;
    this.from.set(from);
    this.to.set(to);
    this.paging.restart();
  }
}
