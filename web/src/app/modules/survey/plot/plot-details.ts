import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
  viewChildren,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { PlotMap } from './plot-map';
import { t } from '../../../core/i18n';
import { DialogClose } from '../../../shared/components/dialog-close';
import {
  type PlotView,
  type SubmissionDetail,
  SurveyService,
} from '../../../core/services/survey.service';
import { CHANNEL_LABEL, EVENT_LABEL, FLAG_LABEL } from '../survey-labels';

/**
 * The history lists what the surveyor did on the phone: one row per survey sent (with its photos, changes and the
 * decision made on it). A photo of a sent survey is not a row of its own; a photo never sent still is.
 */
const SURVEYOR_EVENTS = ['SUBMITTED', 'RESUBMITTED', 'PHOTO_UPLOADED', 'REFUSED', 'CONFLICT'];
const DECISIONS = ['AUTO_APPROVED', 'REVIEW_APPROVED', 'REVIEW_RETURNED', 'REVIEW_REJECTED'];

/**
 * The plot's details first (the latest state); a click on a history row shows the plot as it stood at that time.
 * The survey's phone, device and place come from the survey the row belongs to (the nearest one at or before it).
 * Plot values are always the current ones: the API keeps no older copy of them.
 */
@Component({
  selector: 'app-plot-details',
  imports: [DatePipe, RouterLink, DialogClose, PlotMap],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './plot-details.html',
})
export class PlotDetails {
  protected readonly t = t;
  /** History reads Submitted, then Approved, whether a reviewer or reviewer mode off approved it. */
  protected readonly eventLabel: Record<string, string> = {
    ...EVENT_LABEL,
    AUTO_APPROVED: EVENT_LABEL['REVIEW_APPROVED'],
  };
  protected readonly flagLabel = FLAG_LABEL;
  protected readonly channelLabel = CHANNEL_LABEL;
  private readonly api = inject(SurveyService);
  private readonly mapDialog = viewChild.required<ElementRef<HTMLDialogElement>>('mapDialog');
  private readonly photoDialog = viewChild.required<ElementRef<HTMLDialogElement>>('photoDialog');

  readonly plot = input.required<PlotView>();
  /** Form questions then file columns, already named (from the plot page). */
  readonly values = input.required<{ name: string; label: string; value: string }[]>();
  readonly photoUrls = input.required<Record<number, string>>();
  /** A photo to fetch: its thumbnail came into view, or it was opened big. */
  readonly needPhoto = output<number>();
  private readonly thumbs = viewChildren<ElementRef<HTMLElement>>('thumb');

  /** The history row shown; 0 is the newest, so the latest state. */
  protected readonly selected = signal(0);
  protected readonly latest = computed(() => this.selected() === 0);
  private readonly cache = signal<Record<number, SubmissionDetail | 'failed'>>({});
  protected readonly bigPhoto = signal<PlotView['photos'][number] | null>(null);
  /** The map in the dialog is made only while the dialog is open. */
  protected readonly mapOpen = signal(false);

  /**
   * What the surveyor did, newest first. `at` is the row's place in the whole history; `decision` the verdict on its
   * survey; the rest is what the survey held (the log keeps these counts at the time it was sent).
   */
  protected readonly rows = computed(() => {
    const { history, photos } = this.plot();
    const sent = new Set(photos.map((photo) => photo.id));
    return history
      .map((entry, at) => ({
        entry,
        at,
        decision:
          entry.submissionId === null
            ? null
            : (history.find(
                (one) => DECISIONS.includes(one.event) && one.submissionId === entry.submissionId,
              ) ?? null),
        photos: photos.filter((photo) => photo.submissionId === entry.submissionId).length,
        changed: Number(entry.detail['changed']) || 0,
        shape: entry.detail['shape'] === true,
        flags: Array.isArray(entry.detail['flags']) ? (entry.detail['flags'] as string[]) : [],
      }))
      .filter(
        ({ entry }) =>
          entry.channel === 'MOBILE' &&
          SURVEYOR_EVENTS.includes(entry.event) &&
          (entry.event !== 'PHOTO_UPLOADED' || !sent.has(Number(entry.detail['photoId']))),
      );
  });
  protected readonly current = computed(() => this.rows()[this.selected()] ?? null);
  /** Everything at or before the row shown (admin decisions too), newest first; the latest view is all of it. */
  private readonly upto = computed(() =>
    this.plot().history.slice(this.latest() ? 0 : (this.current()?.at ?? 0)),
  );
  protected readonly entry = computed(() => this.current()?.entry ?? null);
  /** The decision made on the shown row's survey: approved, returned or rejected, by whom and why. */
  protected readonly decision = computed(() => this.current()?.decision ?? null);
  /** The survey shown: the row's own, or else the nearest earlier one. */
  protected readonly surveyId = computed(
    () =>
      this.entry()?.submissionId ??
      this.upto().find((row) => row.submissionId !== null)?.submissionId ??
      null,
  );
  protected readonly survey = computed(() => {
    const id = this.surveyId();
    const found = id === null ? undefined : this.cache()[id];
    return found && found !== 'failed' ? found : null;
  });
  protected readonly surveyFailed = computed(() => {
    const id = this.surveyId();
    return id !== null && this.cache()[id] === 'failed';
  });
  /** The photos of the surveys sent up to the row shown (the latest view: all of them). */
  protected readonly photos = computed(() => {
    if (this.latest()) return this.plot().photos;
    const sent = new Set(this.upto().map((row) => row.submissionId));
    return this.plot().photos.filter((photo) => sent.has(photo.submissionId));
  });
  /** Whether the reviewer mode was on when this survey was sent (older logs: it was on unless approved by itself). */
  protected readonly reviewMode = computed(() => {
    const id = this.surveyId();
    const { history } = this.plot();
    const sent = history.find(
      (row) => row.submissionId === id && row.detail['reviewMode'] !== undefined,
    );
    return sent
      ? sent.detail['reviewMode'] === true
      : !history.some((row) => row.submissionId === id && row.event === 'AUTO_APPROVED');
  });
  constructor() {
    effect(() => {
      const id = this.surveyId();
      if (id !== null && !untracked(this.cache)[id]) void this.fetch(id);
    });
    // Thumbnails are fetched as they scroll into view (all at once where the browser cannot tell).
    const idOf = (el: Element) => Number((el as HTMLElement).dataset['photo']);
    const seen =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver((entries) =>
            entries
              .filter((one) => one.isIntersecting)
              .forEach((one) => this.needPhoto.emit(idOf(one.target))),
          );
    effect(() => {
      seen?.disconnect();
      for (const thumb of this.thumbs())
        if (seen) seen.observe(thumb.nativeElement);
        else this.needPhoto.emit(idOf(thumb.nativeElement));
    });
    effect(() => {
      const photo = this.bigPhoto();
      if (photo) this.needPhoto.emit(photo.id);
    });
    inject(DestroyRef).onDestroy(() => seen?.disconnect());
  }

  private async fetch(id: number): Promise<void> {
    try {
      const found = await this.api.submission(id);
      this.cache.update((all) => ({ ...all, [id]: found }));
    } catch {
      this.cache.update((all) => ({ ...all, [id]: 'failed' }));
    }
  }

  protected select(index: number): void {
    this.selected.set(index);
  }

  /** The plot on the map in a dialog (the page's "Show on map" button opens it). */
  openMap(): void {
    this.mapOpen.set(true);
    this.mapDialog().nativeElement.showModal();
  }

  protected readonly photoIndex = computed(() =>
    this.photos().findIndex((photo) => photo.id === this.bigPhoto()?.id),
  );

  /** The next (1) or previous (-1) photo, going round. */
  protected step(by: 1 | -1): void {
    const all = this.photos();
    this.bigPhoto.set(all[(this.photoIndex() + by + all.length) % all.length] ?? null);
  }

  protected closePhoto(): void {
    this.photoDialog().nativeElement.close();
  }

  protected openPhoto(photo: PlotView['photos'][number]): void {
    this.bigPhoto.set(photo);
    this.photoDialog().nativeElement.showModal();
  }
}
