import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { errorMessage } from '../../../core/api-error';
import { t } from '../../../core/i18n';
import { AuthService } from '../../../core/services/auth.service';
import { type MapColours, SurveyService } from '../../../core/services/survey.service';

/**
 * The colours of surveyed plots on the map: one for a plot whose survey was approved, one for a plot with a survey
 * waiting for review. Every other plot keeps its layer's style. One setting for every layer and scheme.
 */
@Component({
  selector: 'app-map-colours',
  imports: [DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section
      class="panel flex max-w-2xl flex-col gap-4"
      [attr.aria-label]="t('Colour configuration')"
    >
      <p class="text-[0.8125rem] text-muted">
        {{
          t(
            'Surveyed plots are drawn on the map in these colours. Every other plot keeps the style of its layer.'
          )
        }}
      </p>
      @for (item of items; track item.id) {
        <div class="flex flex-wrap items-center gap-3">
          <label class="w-52 text-[0.8125rem] font-medium" [for]="item.id">{{ item.label }}</label>
          <input
            [id]="item.id"
            type="color"
            class="h-10 w-14 cursor-pointer rounded-lg border border-line p-0.5"
            [value]="item.value()"
            [disabled]="!canEdit || busy()"
            (input)="item.value.set($any($event.target).value); done.set('')"
          />
          <span class="font-mono text-xs text-muted">{{ item.value() }}</span>
        </div>
      }
      @if (saved(); as s) {
        <p class="text-xs text-muted">
          {{
            s.updatedBy
              ? t(
                  'Last changed by {0} on {1}',
                  s.updatedBy,
                  (s.updatedAt | date: 'dd/MM/yyyy, HH:mm') ?? ''
                )
              : t('Default colours, never changed')
          }}
        </p>
      }
      @if (!canEdit) {
        <p class="text-xs text-muted">
          {{ t('Only someone who may edit the survey form can change these colours.') }}
        </p>
      }
      @if (error()) {
        <p class="field-error" role="alert">{{ t.any(error()) }}</p>
      }
      @if (done()) {
        <p class="text-[0.8125rem] font-medium text-good" role="status">{{ done() }}</p>
      }
      @if (canEdit) {
        <div class="flex flex-wrap justify-end gap-2.5">
          <button type="button" class="btn-sm" [disabled]="busy() || !changed()" (click)="undo()">
            {{ t('Undo changes') }}
          </button>
          <button
            type="button"
            class="btn-primary"
            [disabled]="busy() || !changed()"
            (click)="save()"
          >
            {{ t('Save colours') }}
          </button>
        </div>
      }
    </section>
  `,
})
export class MapColoursTab {
  protected readonly t = t;
  private readonly api = inject(SurveyService);
  protected readonly canEdit = inject(AuthService).can('survey_form.UPDATE');
  protected readonly approved = signal('');
  protected readonly waiting = signal('');
  protected readonly saved = signal<MapColours | null>(null);
  protected readonly error = signal('');
  protected readonly done = signal('');
  protected readonly busy = signal(false);
  protected readonly items = [
    { id: 'colour-approved', label: t('Survey approved'), value: this.approved },
    { id: 'colour-waiting', label: t('Survey waiting for review'), value: this.waiting },
  ];
  protected readonly changed = computed(() => {
    const s = this.saved();
    return !!s && (s.approvedColour !== this.approved() || s.waitingColour !== this.waiting());
  });

  constructor() {
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      this.take(await this.api.mapColours());
    } catch (error) {
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }

  private take(colours: MapColours): void {
    this.saved.set(colours);
    this.approved.set(colours.approvedColour);
    this.waiting.set(colours.waitingColour);
  }

  protected undo(): void {
    const s = this.saved();
    if (s) this.take(s);
    this.error.set('');
  }

  protected async save(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.done.set('');
    try {
      this.take(
        await this.api.saveMapColours({
          approvedColour: this.approved(),
          waitingColour: this.waiting(),
        }),
      );
      this.done.set(t('Colours saved. The map shows them the next time it is opened.'));
    } catch (error) {
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    } finally {
      this.busy.set(false);
    }
  }
}
