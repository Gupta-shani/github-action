import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { BackButton } from '../../../shared/components/back-button';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { apiErrorMessage } from '../../../core/api-error';
import { t } from '../../../core/i18n';
import { SurveyService } from '../../../core/services/survey.service';
import { ListState } from '../../../shared/components/list-state';

/**
 * One survey photo at full size: where a photo link of a CSV export lands. The image comes through the signed-in API
 * (the server checks the place and the person again), never from a public address.
 */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-survey-photo',
  imports: [ListState, BackButton, PageHead],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex flex-col gap-4">
      <app-page-head [title]="t('Photo #{0}', id())" [detail]="true">
        <app-back-button />
      </app-page-head>
      @if (error()) {
        <p class="field-error" role="alert">{{ t.any(error()) }}</p>
      } @else if (url(); as src) {
        <img
          [src]="src"
          [alt]="t('Photo #{0}', id())"
          class="max-h-[80vh] w-auto max-w-full self-start rounded-lg border border-line"
        />
      } @else {
        <app-list-state [loading]="true" />
      }
    </div>
  `,
})
export class SurveyPhoto {
  protected readonly t = t;
  private readonly api = inject(SurveyService);
  protected readonly id = signal(0);
  protected readonly url = signal<string | null>(null);
  protected readonly error = signal('');
  /** Counts loads (and the page closing): an image that arrives for an older one is let go at once. */
  private loads = 0;

  constructor() {
    inject(ActivatedRoute)
      .paramMap.pipe(takeUntilDestroyed())
      .subscribe((params) => void this.load(Number(params.get('id'))));
    inject(DestroyRef).onDestroy(() => {
      this.loads++;
      this.drop();
    });
  }

  private drop(): void {
    const url = this.url();
    if (url) URL.revokeObjectURL(url);
    this.url.set(null);
  }

  private async load(id: number): Promise<void> {
    this.id.set(id);
    this.error.set('');
    this.drop();
    const load = ++this.loads;
    try {
      const blob = await this.api.photo(id);
      if (load === this.loads) this.url.set(URL.createObjectURL(blob));
    } catch (error) {
      if (load === this.loads)
        this.error.set(await apiErrorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }
}
