import { DatePipe, DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { errorMessage } from '../../../core/api-error';
import { t } from '../../../core/i18n';
import { DialogClose } from '../../../shared/components/dialog-close';
import {
  type BulkCounts,
  type ReviewerFilters,
  type ReviewerPage,
  type ReviewerPerson,
  type ReviewerScheme,
  type SchemeReviewers,
  SurveyService,
} from '../../../core/services/survey.service';
import { PersonPicker } from './person-picker';
import { Pager } from '../../../shared/components/pager';
import { ServerPaging } from '../../../shared/paging';
import { ListState } from '../../../shared/components/list-state';

const SEARCH_PAUSE_MS = 300;
const FALLBACK = 'Your session has ended. Sign in again.';

/** What a message popup says and, when something can be done about it, the button for it. */
interface Notice {
  title: string;
  message: string;
  /** Open Data To review, where the surveys that block the change are decided. */
  review: boolean;
  /** Offer to list a reviewer for this scheme (the change was blocked for want of one). */
  assign: ReviewerScheme | null;
}

/**
 * Who reviews each scheme. A table of every scheme in the person's places, paged on the server so 10,000+ schemes load as fast
 * as 10: search, zone, reviewer mode and reviewers filters, and the people listed for each. Reviewers are added and removed one
 * scheme at a time (side dialog) or for many at once (ticked rows, or everything the filters match). Reviewer mode lives in the
 * same table: it cannot be turned on without a listed reviewer, nor off while surveys wait.
 */
@Component({
  selector: 'app-reviewers',
  imports: [ListState, DatePipe, DecimalPipe, DialogClose, PersonPicker, RouterLink, Pager],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './reviewers.html',
})
export class Reviewers {
  protected readonly t = t;
  private readonly api = inject(SurveyService);
  private readonly modeDialog = viewChild.required<ElementRef<HTMLDialogElement>>('modeDialog');
  private readonly panelDialog = viewChild.required<ElementRef<HTMLDialogElement>>('panelDialog');
  private readonly bulkDialog = viewChild.required<ElementRef<HTMLDialogElement>>('bulkDialog');
  private readonly noticeDialog = viewChild.required<ElementRef<HTMLDialogElement>>('noticeDialog');
  private readonly picker = viewChild<PersonPicker>('schemePicker');

  /** The filters (the words among them: a bulk change can take "every scheme they match"); page and size are in `paging`. */
  protected readonly filters = signal<ReviewerFilters>({});
  protected readonly paging = new ServerPaging(() => void this.load());
  protected readonly page = signal<ReviewerPage | null>(null);
  protected readonly zones = signal<{ zoneCd: number; name: string }[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly done = signal('');

  // Ticked rows: the schemes ticked by hand, or "every scheme the filters match".
  protected readonly ticked = signal<ReadonlySet<number>>(new Set());
  protected readonly allMatching = signal(false);
  protected readonly selectedCount = computed(() =>
    this.allMatching() ? (this.page()?.total ?? 0) : this.ticked().size,
  );
  protected readonly changeable = computed(() =>
    (this.page()?.rows ?? []).filter((row) => row.canChange),
  );
  protected readonly pageTicked = computed(
    () =>
      this.changeable().length > 0 &&
      this.changeable().every((row) => this.allMatching() || this.ticked().has(row.schemeCd)),
  );

  protected readonly notice = signal<Notice | null>(null);

  // Turning reviewer mode on or off needs a reason, kept in the survey log.
  protected readonly switching = signal<ReviewerScheme | null>(null);
  protected readonly reason = signal('');
  protected readonly reasonError = signal('');
  protected readonly busy = signal(false);
  protected readonly dialogError = signal('');

  // One scheme: who is listed.
  protected readonly panel = signal<SchemeReviewers | null>(null);
  protected readonly newPerson = signal<ReviewerPerson | null>(null);
  protected readonly removing = signal<SchemeReviewers['reviewers'][number] | null>(null);
  protected readonly searchCandidates = (q: string) =>
    this.api.reviewerCandidates(this.panel()!.schemeCd, q);

  // Many schemes at once.
  protected readonly bulkPerson = signal<ReviewerPerson | null>(null);
  protected readonly counts = signal<BulkCounts | null>(null);
  protected readonly searchPeople = (q: string) => this.api.reviewerPeople(q);

  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  /** Counters of the table, the scheme panel and the many-schemes preview: only the newest answer of each is shown. */
  private loads = 0;
  private panelLoads = 0;
  private previews = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.searchTimer));
    void this.load();
    void this.api
      .reviewerZones()
      .then((zones) => this.zones.set(zones))
      .catch(() => undefined);
  }

  // ------------------------------------------------------------------------------------------------- the table

  private async load(): Promise<void> {
    const load = ++this.loads;
    this.loading.set(true);
    try {
      const page = await this.api.reviewerSchemes({
        ...this.filters(),
        ...this.paging.pageQuery(),
      });
      if (load !== this.loads || this.paging.settle(page.total)) return;
      this.page.set(page);
      this.error.set('');
    } catch (error) {
      if (load === this.loads) this.error.set(errorMessage(error, FALLBACK));
    } finally {
      if (load === this.loads) this.loading.set(false);
    }
  }

  /** A filter changed: back to the first page, nothing ticked. */
  protected filter(change: Partial<ReviewerFilters>): void {
    this.filters.update((now) => ({ ...now, ...change }));
    this.clearTicks();
    this.paging.restart();
  }

  protected search(text: string): void {
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(
      () => this.filter({ q: text.trim() || undefined }),
      SEARCH_PAUSE_MS,
    );
  }

  protected code(value: string): number | undefined {
    return value ? Number(value) : undefined;
  }

  /** The zone filter: a zone, every zone, or the villages (which have no zone). */
  protected chooseZone(value: string): void {
    this.filter(
      value === 'village'
        ? { zoneCd: undefined, kind: 'village' }
        : { zoneCd: this.code(value), kind: undefined },
    );
  }

  protected attention(kind: 'modeOnNoReviewer' | 'waitingNoReviewer'): void {
    this.filter({ attention: this.filters().attention === kind ? undefined : kind });
  }

  protected clearFilters(): void {
    this.filters.set({});
    this.clearTicks();
    this.paging.restart();
  }

  protected get filtered(): boolean {
    const { q, zoneCd, kind, mode, reviewers, attention } = this.filters();
    return !!(q || zoneCd || kind || mode || reviewers || attention);
  }

  // ------------------------------------------------------------------------------------------------- ticking rows

  protected tick(row: ReviewerScheme, on: boolean): void {
    this.allMatching.set(false);
    this.ticked.update((now) => {
      const next = new Set(now);
      if (on) next.add(row.schemeCd);
      else next.delete(row.schemeCd);
      return next;
    });
  }

  protected tickPage(on: boolean): void {
    this.allMatching.set(false);
    this.ticked.update((now) => {
      const next = new Set(now);
      for (const row of this.changeable()) {
        if (on) next.add(row.schemeCd);
        else next.delete(row.schemeCd);
      }
      return next;
    });
  }

  protected clearTicks(): void {
    this.ticked.set(new Set());
    this.allMatching.set(false);
  }

  // ------------------------------------------------------------------------------------------------- reviewer mode

  /** Turning on needs a reviewer; turning off needs nothing waiting. The server says the same; here it is said before a reason is asked. */
  protected ask(row: ReviewerScheme): void {
    if (!row.on && row.reviewers === 0) {
      this.show({
        title: t('Reviewer mode cannot be turned on yet'),
        message: t('Please assign a reviewer first on this scheme, then turn on reviewer mode.'),
        review: false,
        assign: row,
      });
      return;
    }
    if (row.on && row.waiting > 0) {
      this.show({
        title: t('Reviewer mode cannot be turned off yet'),
        message:
          row.waiting === 1
            ? t(
                '1 survey is pending for review in this scheme. Please review it first, then turn off reviewer mode.',
              )
            : t(
                '{0} surveys are pending for review in this scheme. Please review them first, then turn off reviewer mode.',
                row.waiting,
              ),
        review: true,
        assign: null,
      });
      return;
    }
    this.switching.set(row);
    this.reason.set('');
    this.reasonError.set('');
    this.dialogError.set('');
    this.modeDialog().nativeElement.showModal();
  }

  protected async confirm(): Promise<void> {
    const row = this.switching();
    if (!row || this.busy()) return;
    if (!this.reason().trim()) {
      this.reasonError.set(t('Give the reason for the switch'));
      return;
    }
    this.busy.set(true);
    try {
      await this.api.setReviewMode(row.schemeCd, !row.on, this.reason().trim());
      this.done.set(
        row.on
          ? t('Reviewer mode is off for {0}.', row.schemeName)
          : t('Reviewer mode is on for {0}.', row.schemeName),
      );
      this.modeDialog().nativeElement.close();
      await this.load();
    } catch (error) {
      this.dialogError.set(errorMessage(error, FALLBACK));
    } finally {
      this.busy.set(false);
    }
  }

  // ------------------------------------------------------------------------------------------------- one scheme

  protected async open(row: Pick<ReviewerScheme, 'schemeCd'>): Promise<void> {
    this.reason.set('');
    this.reasonError.set('');
    this.dialogError.set('');
    this.newPerson.set(null);
    this.panel.set(null);
    this.panelDialog().nativeElement.showModal();
    await this.refreshPanel(row.schemeCd);
  }

  /** The panel of a scheme; an answer for a scheme opened before (or an older refresh) is dropped. */
  private async refreshPanel(schemeCd: number): Promise<void> {
    const load = ++this.panelLoads;
    try {
      const panel = await this.api.reviewerScheme(schemeCd);
      if (load === this.panelLoads) this.panel.set(panel);
    } catch (error) {
      if (load === this.panelLoads) this.dialogError.set(errorMessage(error, FALLBACK));
    }
  }

  /** The reason is needed before anyone is added or removed; it is kept in the survey log. */
  private needReason(): boolean {
    if (this.reason().trim()) return true;
    this.reasonError.set(t('Give the reason for this change'));
    return false;
  }

  protected async add(): Promise<void> {
    const panel = this.panel();
    const person = this.newPerson();
    if (!panel || !person || this.busy() || !this.needReason()) return;
    this.busy.set(true);
    this.dialogError.set('');
    try {
      await this.api.addReviewer(panel.schemeCd, person.userId, this.reason().trim());
      this.done.set(t('{0} is now a reviewer of {1}.', person.fullName, panel.schemeName));
      this.picker()?.reset();
      await Promise.all([this.refreshPanel(panel.schemeCd), this.load()]);
    } catch (error) {
      this.dialogError.set(errorMessage(error, FALLBACK));
    } finally {
      this.busy.set(false);
    }
  }

  /**
   * A reviewer is taken off, unless they are the only one who can still review and surveys wait or reviewer mode is on
   * (the API refuses that too). Someone who can no longer review can always go.
   */
  protected remove(person: SchemeReviewers['reviewers'][number]): void {
    const panel = this.panel();
    if (!panel || this.busy() || !this.needReason()) return;
    const last =
      person.canReview && !panel.reviewers.some((other) => other !== person && other.canReview);
    if (last && panel.waiting > 0) {
      this.show({
        title: t('Reviewer cannot be removed yet'),
        message:
          panel.waiting === 1
            ? t(
                '1 survey is pending for review in this scheme. Please review it first, then remove the reviewer.',
              )
            : t(
                '{0} surveys are pending for review in this scheme. Please review them first, then remove the reviewer.',
                panel.waiting,
              ),
        review: true,
        assign: null,
      });
      return;
    }
    if (last && panel.on) {
      this.show({
        title: t('Reviewer cannot be removed yet'),
        message: t(
          'This is the only reviewer who can review surveys of this scheme, and reviewer mode is on. Please add another reviewer first, or turn off reviewer mode, then remove this reviewer.',
        ),
        review: false,
        assign: null,
      });
      return;
    }
    this.removing.set(person);
    void this.removeNow();
  }

  private async removeNow(): Promise<void> {
    const panel = this.panel();
    const person = this.removing();
    if (!panel || !person || this.busy()) return;
    this.busy.set(true);
    this.dialogError.set('');
    try {
      await this.api.removeReviewer(panel.schemeCd, person.userId, this.reason().trim());
      this.done.set(t('{0} is no longer a reviewer of {1}.', person.fullName, panel.schemeName));
      await Promise.all([this.refreshPanel(panel.schemeCd), this.load()]);
    } catch (error) {
      this.dialogError.set(errorMessage(error, FALLBACK));
    } finally {
      this.removing.set(null);
      this.busy.set(false);
    }
  }

  // ------------------------------------------------------------------------------------------------- many schemes

  protected openBulk(): void {
    this.reason.set('');
    this.reasonError.set('');
    this.dialogError.set('');
    this.bulkPerson.set(null);
    this.counts.set(null);
    this.bulkDialog().nativeElement.showModal();
  }

  /** The ticked schemes, or every scheme the filters match (the page and size are the server's concern, not the filter's). */
  private scope() {
    return this.allMatching() ? { filter: this.filters() } : { schemeCds: [...this.ticked()] };
  }

  protected async choose(person: ReviewerPerson | null): Promise<void> {
    const preview = ++this.previews;
    this.bulkPerson.set(person);
    this.counts.set(null);
    this.dialogError.set('');
    if (!person) return;
    try {
      const counts = await this.api.previewReviewers(person.userId, 'preview', this.scope());
      if (preview === this.previews) this.counts.set(counts);
    } catch (error) {
      if (preview === this.previews) this.dialogError.set(errorMessage(error, FALLBACK));
    }
  }

  protected async assign(): Promise<void> {
    const person = this.bulkPerson();
    if (!person || this.busy() || !this.needReason()) return;
    this.busy.set(true);
    this.dialogError.set('');
    try {
      const result = await this.api.assignReviewers(
        person.userId,
        this.reason().trim(),
        this.scope(),
      );
      this.done.set(
        result.add === 1
          ? t('{0} was listed as a reviewer of 1 scheme.', person.fullName)
          : t('{0} was listed as a reviewer of {1} schemes.', person.fullName, result.add),
      );
      this.bulkDialog().nativeElement.close();
      this.clearTicks();
      await this.load();
    } catch (error) {
      this.dialogError.set(errorMessage(error, FALLBACK));
    } finally {
      this.busy.set(false);
    }
  }

  // ------------------------------------------------------------------------------------------------- popups

  private show(notice: Notice): void {
    this.notice.set(notice);
    this.noticeDialog().nativeElement.showModal();
  }

  protected assignFromNotice(): void {
    const row = this.notice()?.assign;
    this.noticeDialog().nativeElement.close();
    if (row) void this.open(row);
  }
}
