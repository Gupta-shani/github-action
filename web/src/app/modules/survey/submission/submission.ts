import { DatePipe, DecimalPipe } from '@angular/common';
import { BackButton } from '../../../shared/components/back-button';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { errorMessage } from '../../../core/api-error';
import { lang, t } from '../../../core/i18n';
import {
  type PlotPart,
  type SubmissionDetail,
  SurveyService,
  type Value,
} from '../../../core/services/survey.service';
import {
  CHANNEL_LABEL,
  EVENT_LABEL,
  FLAG_LABEL,
  placeLine,
  shownValue,
  STATUS_LABEL,
  STATUS_PILL,
  bearingShown,
  networkShown,
} from '../survey-labels';
import { PlotSketch } from './plot-sketch';
import { ListState } from '../../../shared/components/list-state';

type Decision = 'APPROVE' | 'RETURN' | 'REJECT';

/** The attribute holding a plot's number (Plot_No in any case, as the API reads it). */
const PLOT_NO_PROPERTY = /^plot[ _]?no$/i;

/** One survey: what changed (old and new), its shape and photos, where and from which device, its history; and its review. */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-submission',
  imports: [PageHead, ListState, BackButton, DatePipe, DecimalPipe, RouterLink, PlotSketch],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './submission.html',
})
export class Submission {
  protected readonly t = t;
  protected readonly placeLine = placeLine;
  private readonly api = inject(SurveyService);
  protected readonly statusLabel = STATUS_LABEL;
  protected readonly statusPill = STATUS_PILL;
  protected readonly flagLabel = FLAG_LABEL;
  protected readonly eventLabel = EVENT_LABEL;
  protected readonly channelLabel = CHANNEL_LABEL;
  protected readonly item = signal<SubmissionDetail | null>(null);
  protected readonly error = signal('');
  protected readonly note = signal('');
  protected readonly busy = signal(false);
  protected readonly reviewError = signal('');
  /** Photo id → a URL of the image held in memory. */
  protected readonly photoUrls = signal<Record<number, string>>({});
  /** The survey's answers in the order of its form (the stored object has no order). */
  protected readonly changes = computed(() => {
    const order = new Map((this.item()?.formFields ?? []).map((field, i) => [field.key, i]));
    return Object.entries(this.item()?.changes ?? {})
      .map(([key, change]) => ({ key, ...change }))
      .sort((a, b) => (order.get(a.key) ?? 999) - (order.get(b.key) ?? 999));
  });
  /** Field key → its label in the form version the survey was filled in, in Hindi when the admin gave one. */
  protected readonly fieldLabels = computed(() => {
    const hindi = lang() === 'hi';
    return new Map(
      (this.item()?.formFields ?? []).map((field) => [
        field.key,
        (hindi && field.labelHi) || field.label,
      ]),
    );
  });
  /** An answer as a person reads it: a choice by its label (Hindi when shown in Hindi), anything else as written. */
  protected answer(key: string, value: Value): string {
    const field = this.item()?.formFields.find((f) => f.key === key);
    const hindi = lang() === 'hi';
    const label = (v: string) => {
      const option = field?.options?.find((o) => o.value === v);
      return option ? (hindi && option.labelHi) || option.label : v;
    };
    if (field?.options && typeof value === 'string') return label(value);
    if (field?.options && Array.isArray(value)) return value.map(label).join(', ');
    return t.any(shownValue(value));
  }
  /** The page title: the plot, the new plot with its number, the plot divided, or the plots joined. */
  protected readonly title = computed(() => {
    const s = this.item();
    if (!s) return '';
    const no = s.plotNo ?? String(s.featureId ?? '');
    switch (s.kind) {
      case 'NEW_PLOT':
        return t('New plot {0}', no);
      case 'SPLIT':
        return t('Plot {0} split', this.dividedNo());
      case 'MERGE':
        return t('Plots {0} merged', this.joinedNumbers());
      default:
        return t('Plot {0}', no);
    }
  });
  /** The answers a new part of a divide was given that differ from the divided plot's. */
  protected partChanges(part: PlotPart): { key: string; label: string; new: Value }[] {
    return Object.entries(part.changes ?? {})
      .filter(([, change]) => shownValue(change.old) !== shownValue(change.new))
      .map(([key, change]) => ({ key, label: change.label, new: change.new }));
  }
  /** A divided plot's number before the divide (the part staying the plot may have been given a new one). */
  protected readonly dividedNo = computed(() => {
    const s = this.item();
    const renumbered = this.changes().find(
      (change) => change.changed && PLOT_NO_PROPERTY.test(change.property),
    );
    return String((renumbered ? renumbered.old : s?.plotNo) ?? s?.featureId ?? '');
  });
  /** The plots of a join, by their numbers. */
  protected readonly joinedNumbers = computed(() =>
    (this.item()?.joined ?? []).map((p) => p.plotNo ?? p.featureId).join(', '),
  );
  /** The other parts of a divide, labelled with their numbers on the sketch (the shape itself keeps the plot's number). */
  protected readonly sketchParts = computed(() => {
    const s = this.item();
    return s?.kind === 'SPLIT'
      ? (s.parts ?? []).map((part) => ({ no: part.no, geometry: part.geometry }))
      : [];
  });
  protected readonly network = networkShown;
  protected readonly bearing = bearingShown;
  protected readonly changedCount = computed(
    () => this.changes().filter((change) => change.changed).length,
  );
  /** Counts loads (and the page closing): answers and photos that arrive for an older one are let go. */
  private loads = 0;

  constructor() {
    inject(ActivatedRoute)
      .paramMap.pipe(takeUntilDestroyed())
      .subscribe((params) => void this.load(Number(params.get('id'))));
    inject(DestroyRef).onDestroy(() => {
      this.loads++;
      this.dropPhotos();
    });
  }

  private dropPhotos(): void {
    Object.values(this.photoUrls()).forEach((url) => URL.revokeObjectURL(url));
    this.photoUrls.set({});
  }

  private async load(id: number): Promise<void> {
    const load = ++this.loads;
    this.error.set('');
    this.reviewError.set('');
    this.note.set('');
    this.dropPhotos();
    // Another survey: the previous one (and its review buttons) goes at once, so no decision can reach it.
    if (this.item()?.id !== id) this.item.set(null);
    try {
      const item = await this.api.submission(id);
      if (load !== this.loads) return;
      this.item.set(item);
      for (const photo of item.photos) {
        this.api
          .photo(photo.id)
          .then((blob) => {
            if (load === this.loads)
              this.photoUrls.update((urls) => ({ ...urls, [photo.id]: URL.createObjectURL(blob) }));
          })
          .catch(() => undefined);
      }
    } catch (error) {
      if (load !== this.loads) return;
      this.item.set(null);
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }

  protected async decide(decision: Decision): Promise<void> {
    const item = this.item();
    if (!item || this.busy()) return;
    if (decision !== 'APPROVE' && !this.note().trim()) {
      this.reviewError.set('Give the reason, so the surveyor knows what to do');
      return;
    }
    this.busy.set(true);
    this.reviewError.set('');
    try {
      await this.api.review(item.id, decision, this.note().trim());
      // Shown again with its decision, unless another survey was opened meanwhile.
      if (this.item()?.id === item.id) await this.load(item.id);
    } catch (error) {
      this.reviewError.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    } finally {
      this.busy.set(false);
    }
  }
}
