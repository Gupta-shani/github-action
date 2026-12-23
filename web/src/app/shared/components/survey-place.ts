import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { t } from '../../core/i18n';
import type { SurveyPlace as Place } from '../../core/services/survey.service';

/**
 * Where a survey was made, in one table cell: a Scheme chip with the scheme and its zone, or a Village chip with the
 * village and the scheme (and zone) the surveyor had open. A scheme survey names no village; a village survey is not
 * counted in its scheme.
 */
@Component({
  selector: 'app-survey-place',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let p = place();
    @if (p.surveyType === 'VILLAGE') {
      <span class="tag bg-warn-soft text-warn">{{
        t('Village')
      }}</span>
      {{ ' ' + (p.villageName ?? '–') }}
      <div class="text-xs text-muted">{{ villageScheme() }}</div>
    } @else {
      <span class="tag bg-info-soft text-info">{{
        t('Scheme')
      }}</span>
      {{ ' ' + (p.schemeName ?? '–') }}
      <div class="text-xs text-muted">{{ p.zoneName ?? '' }}</div>
    }
  `,
})
export class SurveyPlace {
  protected readonly t = t;
  readonly place = input.required<Place>();
  /** A village survey's scheme with its zone, as "Scheme (Zone)". */
  protected readonly villageScheme = computed(() => {
    const { schemeName, zoneName } = this.place();
    if (!schemeName) return t('Scheme not known');
    return zoneName ? `${schemeName} (${zoneName})` : schemeName;
  });
}
