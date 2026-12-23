import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { GeometryType } from '../../../../core/services/gis.service';
import type { SymbolStyle } from '../../../../shared/map/style.model';

const SHAPES: Record<string, string> = {
  square: 'M5 5h14v14H5z',
  triangle: 'M12 3.5 21 19.5H3z',
  diamond: 'M12 3 19 12 12 21 5 12z',
  star: 'M12 2.5l2.7 6 6.5.6-4.9 4.3 1.5 6.4L12 16.4l-5.8 3.4 1.5-6.4L2.8 9.1l6.5-.6z',
  cross: 'M9.5 3h5v6.5H21v5h-6.5V21h-5v-6.5H3v-5h6.5z',
};

/** A small picture of how a symbol draws a point, a line or a surface: used in legends and in the style editor. */
@Component({
  selector: 'app-symbol-swatch',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './symbol-swatch.html',
})
export class SymbolSwatch {
  readonly symbol = input.required<SymbolStyle>();
  readonly geometry = input.required<GeometryType>();

  protected readonly stroke = computed(() => Math.min(4, this.symbol().strokeWidth));
  protected readonly dash = computed(
    () => ({ solid: null, dash: '5 3', dot: '1 3' })[this.symbol().strokeDash],
  );
  protected readonly shape = computed(() => SHAPES[this.symbol().pointShape] ?? null);
}
