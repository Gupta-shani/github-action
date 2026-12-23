import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  input,
  signal,
  viewChild,
  type AfterViewInit,
} from '@angular/core';
import { t } from '../../../core/i18n';
import { MAP_ENGINE, bounds, type MapEngine } from '../../../shared/map/map-engine';
import { GisService } from '../../../core/services/gis.service';
import type { Geometry, Point } from '../../../core/services/survey.service';

/** The plot on the portal's own map: the basemap, the plot's outline and the point picked on the map, zoomed to the plot. */
@Component({
  selector: 'app-plot-map',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div
      #map
      class="h-[360px] w-full overflow-hidden rounded-lg border border-line"
      role="application"
      [attr.aria-label]="t('Map of the plot')"
    ></div>
    @if (message()) {
      <p class="pt-2 text-[0.8125rem] text-danger" role="alert">{{ message() }}</p>
    }
  `,
})
export class PlotMap implements AfterViewInit {
  protected readonly t = t;
  private readonly createEngine = inject(MAP_ENGINE);
  private readonly api = inject(GisService);
  private readonly host = viewChild.required<ElementRef<HTMLDivElement>>('map');
  protected readonly message = signal('');
  private engine: MapEngine | undefined;

  readonly shape = input<Geometry | null>(null);
  /** The point picked on the map for the survey. */
  readonly point = input<Point | null>(null);

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.engine?.destroy();
      // An answer that arrives after the map closed must find no map to draw on.
      this.engine = undefined;
    });
  }

  ngAfterViewInit(): void {
    const engine = this.createEngine(this.host().nativeElement, {});
    this.engine = engine;
    void Promise.all([this.api.basemaps(), engine.ready])
      .then(([basemaps]) => {
        if (this.engine !== engine) return;
        engine.setBasemaps(basemaps, null);
        const features: GeoJSON.Feature[] = [];
        const shape = this.shape();
        if (shape) {
          features.push({ type: 'Feature', properties: {}, geometry: shape as GeoJSON.Geometry });
        }
        const point = this.point();
        if (point) {
          features.push({
            type: 'Feature',
            properties: {},
            geometry: { type: 'Point', coordinates: [point.lon, point.lat] },
          });
        }
        const data: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features };
        engine.setPreview(data, false);
        engine.fit(bounds(data), { maxZoom: 19, animate: false });
      })
      .catch(() => this.message.set(t('The map could not be loaded.')));
  }
}
