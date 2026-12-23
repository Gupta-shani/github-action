import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { errorMessage } from '../../../core/api-error';
import { t } from '../../../core/i18n';
import { DialogClose } from '../../../shared/components/dialog-close';
import { ServerPaging } from '../../../shared/paging';
import { Pager } from '../../../shared/components/pager';
import { type EffectiveAccess, type ReviewedUser, RolesService } from '../services/roles.service';
import { ListState } from '../../../shared/components/list-state';

/** The API calls access unused after as many days (STALE_DAYS in its access review service). */
const STALE_DAYS = 90;

/**
 * A periodic look at who holds which role: where they work, since when, and when they last signed in, the longest unused
 * access first. It only reads; a role is taken away on the Role assignment screen.
 */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-access-review',
  imports: [PageHead, ListState, DatePipe, DialogClose, Pager],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './access-review.html',
})
export class AccessReview {
  protected readonly t = t;
  private readonly api = inject(RolesService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('accessDialog');
  protected readonly staleDays = STALE_DAYS;
  /** The page shown; null until the first answer. */
  protected readonly rows = signal<ReviewedUser[] | null>(null);
  protected readonly error = signal('');
  /** Only the users who have not signed in for STALE_DAYS days, or never. */
  protected readonly onlyUnused = signal(false);
  protected readonly viewing = signal<ReviewedUser | null>(null);
  protected readonly access = signal<EffectiveAccess[] | null>(null);
  protected readonly accessError = signal('');
  protected readonly paging = new ServerPaging(() => void this.load());
  private loads = 0;

  constructor() {
    void this.load();
  }

  /** Only the answer to the latest load is shown; an earlier one that arrives late is dropped. */
  private async load(): Promise<void> {
    const call = ++this.loads;
    try {
      const { rows, total } = await this.api.accessReview({
        ...this.paging.query(),
        unused: this.onlyUnused(),
      });
      if (call === this.loads && !this.paging.settle(total)) {
        this.rows.set(rows);
        this.error.set('');
      }
    } catch (error) {
      if (call === this.loads) {
        this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
      }
    }
  }

  protected showUnused(value: string): void {
    this.onlyUnused.set(value === 'unused');
    this.paging.restart();
  }

  /** What the roles of the user allow, in a dialog. */
  protected async look(user: ReviewedUser): Promise<void> {
    this.viewing.set(user);
    this.access.set(null);
    this.accessError.set('');
    this.dialog().nativeElement.showModal();
    try {
      this.access.set(await this.api.effectiveAccess(user.userId));
    } catch (error) {
      this.accessError.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }
}
