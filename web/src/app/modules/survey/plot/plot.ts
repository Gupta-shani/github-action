import { DatePipe, DecimalPipe } from '@angular/common';
import { BackButton } from '../../../shared/components/back-button';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { errorMessage } from '../../../core/api-error';
import { lang, t } from '../../../core/i18n';
import { lineageNotes } from '../../../shared/map/lineage-notes';
import { type PlotView, SurveyService, type Value } from '../../../core/services/survey.service';
import { placeLine, shownValue } from '../survey-labels';
import { PlotDetails } from './plot-details';
import { ListState } from '../../../shared/components/list-state';

/** One plot: its values as they stand (approved over imported), its photos, where it came from and its survey history. */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-survey-plot',
  imports: [PageHead, ListState, BackButton, DatePipe, DecimalPipe, PlotDetails],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './plot.html',
})
export class SurveyPlot {
  protected readonly t = t;
  protected readonly placeLine = placeLine;
  private readonly api = inject(SurveyService);
  protected readonly details = viewChild(PlotDetails);
  protected readonly plot = signal<PlotView | null>(null);
  protected readonly error = signal('');
  /** Photo id → a URL of the image held in memory. */
  protected readonly photoUrls = signal<Record<number, string>>({});
  /** Form questions first, in form order, by their label and choice labels; then the file's other values by name. */
  protected readonly values = computed(() => {
    const plot = this.plot();
    if (!plot) return [];
    const hindi = lang() === 'hi';
    const fields = new Map(
      plot.fields.map((field, order) => [field.property, { ...field, order }]),
    );
    const choice = (options: PlotView['fields'][number]['options'], value: Value) => {
      const option = options?.find((one) => one.value === String(value));
      return option ? (hindi && option.labelHi) || option.label : value;
    };
    return Object.entries(plot.values)
      .map(([name, value]) => {
        const field = fields.get(name);
        const shown = Array.isArray(value)
          ? value.map((one) => choice(field?.options ?? null, one))
          : choice(field?.options ?? null, value);
        return {
          name,
          label: field ? (hindi && field.labelHi) || field.label : name,
          value: shownValue(shown as Value),
          order: field?.order ?? Number.MAX_SAFE_INTEGER,
        };
      })
      .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
  });
  protected readonly notes = computed(() => lineageNotes(this.plot()?.lineage));
  /** Counts loads (and the page closing): answers and images that arrive for an older one are let go. */
  private loads = 0;
  /** Photos asked for in this load (each is fetched once, when its thumbnail is seen or it is opened). */
  private readonly asked = new Set<number>();

  constructor() {
    inject(ActivatedRoute)
      .paramMap.pipe(takeUntilDestroyed())
      .subscribe(
        (params) => void this.load(Number(params.get('layerId')), Number(params.get('featureId'))),
      );
    inject(DestroyRef).onDestroy(() => {
      this.loads++;
      this.dropPhotos();
    });
  }

  private dropPhotos(): void {
    Object.values(this.photoUrls()).forEach((url) => URL.revokeObjectURL(url));
    this.photoUrls.set({});
    this.asked.clear();
  }

  protected fetchPhoto(id: number): void {
    if (this.asked.has(id)) return;
    this.asked.add(id);
    const load = this.loads;
    this.api
      .photo(id)
      .then((blob) => {
        if (load === this.loads)
          this.photoUrls.update((urls) => ({ ...urls, [id]: URL.createObjectURL(blob) }));
      })
      .catch(() => {
        if (load === this.loads) this.asked.delete(id);
      });
  }

  private async load(layerId: number, featureId: number): Promise<void> {
    this.error.set('');
    this.dropPhotos();
    const load = ++this.loads;
    try {
      const plot = await this.api.plotView(layerId, featureId);
      if (load !== this.loads) return;
      this.plot.set(plot);
    } catch (error) {
      if (load !== this.loads) return;
      this.plot.set(null);
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }
}
