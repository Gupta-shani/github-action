import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { t } from '../../core/i18n';
import { AuthService } from '../../core/services/auth.service';
import { type EngineLayer, MAP_ENGINE, type MapEngine, bounds } from '../../shared/map/map-engine';
import { type Dataset, type GisLayer, GisService } from '../../core/services/gis.service';
import {
  type MapSurvey,
  type Project,
  STATUS_COLOR,
  STATUS_LABEL,
  type Status,
} from './dashboard.model';

/**
 * The real map of the schemes shown: the basemap and each scheme's GIS layers as on the Map page, and a dot per
 * surveyed area in its review colour. A click on a plot picks its scheme; a click on a dot opens that survey.
 * Without the right to see GIS files the map shows the basemap and the dots only.
 */
@Component({
  selector: 'app-survey-map',
  // The map takes the height the panel has: as tall as the panel beside it, never under 320px.
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      #container
      role="region"
      class="min-h-[320px] w-full flex-1 overflow-hidden rounded-[10px] bg-surface-2"
      [attr.aria-label]="label()"
    ></div>
    <div class="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[0.8125rem]">
      @for (status of statuses; track status) {
        <span class="flex items-center gap-1.5">
          <span class="size-2.5 rounded-full" [style.background]="colors[status]"></span
          >{{ t.any(labels[status]) }}
        </span>
      }
    </div>
    @if (selected() !== 'all' || canMap) {
      <div class="mt-2.5 flex flex-wrap justify-end gap-2">
        @if (selected() !== 'all') {
          <button type="button" class="btn-sm" (click)="pick.emit(selected())">
            {{ t('Show all schemes') }}
          </button>
        }
        @if (canMap) {
          <button type="button" class="btn-sm" (click)="openMap()">{{ t('Open in Map') }}</button>
        }
      </div>
    }
  `,
})
export class SurveyMap {
  protected readonly t = t;
  readonly schemes = input.required<Project[]>();
  readonly surveys = input.required<MapSurvey[]>();
  readonly label = input.required<string>();
  /** The scheme chosen in the dashboard's filters ('all': none). */
  readonly selected = input('all');
  readonly pick = output<string>();

  private readonly router = inject(Router);
  private readonly gis = inject(GisService);
  private readonly auth = inject(AuthService);
  protected readonly canMap = this.auth.can('gis_file.VIEW');
  protected readonly colors = STATUS_COLOR;
  protected readonly labels = STATUS_LABEL;
  protected readonly statuses = Object.keys(STATUS_LABEL) as Status[];

  private readonly container = viewChild.required<ElementRef<HTMLElement>>('container');
  private engine: MapEngine | null = null;
  /** Every GIS layer the person may see, and the scheme of each layer's file; empty without the right. */
  private readonly layers = signal<{ layer: GisLayer; scheme: string }[]>([]);
  private readonly ready = signal(false);
  private readonly shown = computed(() => {
    const ids = new Set(this.schemes().map((p) => p.id));
    return this.layers().filter((entry) => ids.has(entry.scheme));
  });

  constructor() {
    const createEngine = inject(MAP_ENGINE);
    effect((onCleanup) => {
      const engine = createEngine(this.container().nativeElement, {
        plainAttribution: true,
        // A dot is a survey: open it. Otherwise a plot of a scheme: pick that scheme.
        onPreviewClick: (properties) => {
          if (properties?.['survey'] && this.auth.can('survey.VIEW'))
            void this.router.navigate(['/survey/submissions', properties['survey']]);
        },
        onClick: (hits) => {
          const scheme = this.layers().find((entry) => entry.layer.id === hits[0]?.layerId)?.scheme;
          if (scheme && scheme !== this.selected()) this.pick.emit(scheme);
        },
      });
      this.engine = engine;
      void this.load(engine);
      onCleanup(() => {
        engine.destroy();
        this.engine = null;
      });
    });
    // The schemes, their layers or the dots changed: draw them and move the view to them.
    effect(() => {
      const layers = this.shown();
      const surveys = this.surveys();
      const schemes = this.schemes();
      if (!this.ready() || !this.engine) return;
      this.engine.setLayers(
        layers.map(({ layer }, index): EngineLayer => ({
          id: layer.id,
          geometryType: layer.geometryType,
          style: layer.style,
          attributes: layer.attributes,
          version: layer.version,
          bbox: layer.bbox,
          zOrder: layers.length - index,
          visible: true,
          opacity: 1,
        })),
      );
      const dots: GeoJSON.FeatureCollection = {
        type: 'FeatureCollection',
        features: surveys.map((s) => ({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
          properties: { survey: s.id, color: STATUS_COLOR[s.status] },
        })),
      };
      this.engine.setPreview(dots, false);
      // The view: the layers' extent, else the dots, else the middle of each scheme's files.
      const centres: GeoJSON.FeatureCollection = {
        type: 'FeatureCollection',
        features: [
          ...layers.flatMap(({ layer }) => (layer.bbox ? corners(layer.bbox) : [])),
          ...dots.features,
          ...schemes.flatMap((p) =>
            p.lat !== null && p.lon !== null ? [point(p.lon, p.lat)] : [],
          ),
        ],
      };
      this.engine.fit(bounds(centres), { maxZoom: 16 });
    });
  }

  private async load(engine: MapEngine): Promise<void> {
    const [basemaps, layers, files] = await Promise.all([
      this.gis.basemaps().catch(() => []),
      this.canMap ? this.gis.layers().catch(() => []) : [],
      this.canMap ? this.gis.datasets().catch((): Dataset[] => []) : [],
    ]);
    await engine.ready;
    if (this.engine !== engine) return;
    engine.setBasemaps(basemaps, null);
    const schemeOf = new Map(files.map((file) => [file.id, String(file.nodeCd)]));
    this.layers.set(
      layers.flatMap((layer) => {
        const scheme = schemeOf.get(layer.datasetId);
        return scheme ? [{ layer, scheme }] : [];
      }),
    );
    this.ready.set(true);
  }

  /** The Map page, on the chosen scheme's first file when one is chosen. */
  protected openMap(): void {
    const layer = this.shown()[0]?.layer;
    void this.router.navigate(
      ['/map'],
      this.selected() !== 'all' && layer ? { queryParams: { dataset: layer.datasetId } } : {},
    );
  }
}

const point = (lon: number, lat: number): GeoJSON.Feature => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [lon, lat] },
  properties: {},
});
const corners = ([west, south, east, north]: [number, number, number, number]) => [
  point(west, south),
  point(east, north),
];
