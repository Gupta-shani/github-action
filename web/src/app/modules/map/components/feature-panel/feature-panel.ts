import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { formatArea, formatLength } from '../../../../shared/map/geo-math';
import type { FeatureDetail } from '../../../../core/services/gis.service';
import { lineageNotes } from '../../../../shared/map/lineage-notes';
import { formatNumber } from '../../../../shared/map/style.model';
import { lang, t } from '../../../../core/i18n';
import { ListState } from '../../../../shared/components/list-state';

const isLink = (value: unknown): value is string =>
  typeof value === 'string' && /^https?:\/\/\S+$/.test(value);

/** Everything about the feature that was clicked: all of its attributes, its size on the ground, where it is. */
@Component({
  selector: 'app-feature-panel',
  imports: [ListState, DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Bounded by the map's panel slot, so a long attribute list scrolls inside the panel, not the page.
  host: { class: 'flex min-h-0 flex-col' },
  templateUrl: './feature-panel.html',
})
export class FeaturePanel {
  protected readonly t = t;
  readonly detail = input<FeatureDetail | null>(null);
  readonly loading = input(false);
  readonly error = input('');
  readonly index = input(0);
  readonly count = input(1);
  /** The person may divide or join this plot on the map. */
  readonly canChange = input(false);
  /** The plot number may be typed here (not hidden from the person): divide and join need it. */
  readonly numbers = input(true);
  readonly plotChange = output<'SPLIT' | 'MERGE'>();
  readonly zoom = output<void>();
  readonly table = output<void>();
  readonly step = output<1 | -1>();
  readonly closed = output<void>();

  /** Where the plot came from (cut from, joined from) and each divide of it: what, who and when. */
  protected readonly lineageNotes = computed(() => lineageNotes(this.detail()?.lineage));

  protected readonly rows = computed(() => {
    const labels = this.detail()?.labels ?? {};
    const hindi = lang() === 'hi';
    return Object.entries(this.detail()?.properties ?? {}).map(([key, value]) => ({
      name: (hindi && labels[key]?.labelHi) || labels[key]?.label || key,
      value:
        typeof value === 'number'
          ? formatNumber(value)
          : typeof value === 'boolean'
            ? value
              ? 'Yes'
              : 'No'
            : String(value),
      link: isLink(value),
    }));
  });

  /** The first text attribute that looks like a name, else the feature number. */
  protected readonly title = computed(() => {
    const feature = this.detail();
    if (!feature) return 'Feature';
    const entries = Object.entries(feature.properties);
    const named = entries.find(
      ([key, value]) => /name|title|label/i.test(key) && typeof value === 'string',
    );
    return named ? String(named[1]) : t('Feature {0}', feature.id);
  });

  protected readonly geometry = computed(() => {
    const feature = this.detail();
    if (!feature) return [];
    // A feature the file holds without a shape: kept as uploaded, with nothing to measure.
    if (feature.geometryType === null || feature.vertices === null || feature.center === null) {
      return [{ name: 'Geometry', value: t('No shape in the file') }];
    }
    const kind = feature.geometryType.replace('MULTI', '').toLowerCase();
    return [
      {
        name: 'Geometry',
        value: t(
          feature.vertices === 1 ? '{0}, {1} vertex' : '{0}, {1} vertices',
          t.any(`${kind.charAt(0).toUpperCase()}${kind.slice(1)}`),
          formatNumber(feature.vertices),
        ),
      },
      ...(feature.areaSqM !== null ? [{ name: 'Area', value: formatArea(feature.areaSqM) }] : []),
      ...(feature.lengthM !== null
        ? [
            {
              name: feature.areaSqM !== null ? 'Perimeter' : 'Length',
              value: formatLength(feature.lengthM),
            },
          ]
        : []),
      {
        name: 'Location',
        value: `${feature.center[1].toFixed(6)}, ${feature.center[0].toFixed(6)}`,
      },
    ];
  });
}
