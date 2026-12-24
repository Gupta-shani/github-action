import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
  viewChild,
  type AfterViewInit,
} from '@angular/core';
import { errorMessage } from '../../../../core/api-error';
import { t } from '../../../../core/i18n';
import {
  type EngineLayer,
  MAP_ENGINE,
  type Hit,
  type MapEngine,
} from '../../../../shared/map/map-engine';
import { filterExpression, type SurveyColours } from '../../../../shared/map/style-compiler';
import type { RuleCondition } from '../../../../shared/map/style.model';
import {
  EXPORT_FORMATS,
  GisService,
  type Basemap,
  type Bbox,
  type Dataset,
  type ExportFormat,
  type FeatureDetail,
  type GisLayer,
} from '../../../../core/services/gis.service';
import { SurveyService } from '../../../../core/services/survey.service';
import { AttributeTable } from '../attribute-table/attribute-table';
import { FeaturePanel } from '../feature-panel/feature-panel';

/** The export format of the kind of file that was uploaded, so its latest data comes back as the same kind of file. */
const SAME_FORMAT: Record<string, ExportFormat> = {
  SHAPEFILE: 'shp',
  KML: 'kml',
  KMZ: 'kmz',
  GEOJSON: 'geojson',
};

/** A village's own file as the panel lists it. */
interface VillageFile {
  id: number;
  name: string;
  bbox: Bbox | null;
  layerIds: number[];
}

/** A layer without filters (one array, so an unchanged layer is seen as unchanged). */
const NO_FILTERS: RuleCondition[] = [];

/** The saved layers of one file on a map; clicking a feature shows its attributes, and its layer's table can be opened. */
@Component({
  selector: 'app-dataset-map',
  imports: [FeaturePanel, AttributeTable],
  host: { class: 'flex flex-col' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="relative min-h-96 flex-1 overflow-hidden">
      <div #map class="h-full w-full" role="application" [attr.aria-label]="label()"></div>
      @if (hits().length > 0) {
        <div
          class="absolute top-3 bottom-3 left-3 flex w-[340px] max-w-[calc(100%-24px)] flex-col justify-start"
        >
          <app-feature-panel
            [detail]="detail()"
            [loading]="loading()"
            [error]="error()"
            [index]="index()"
            [count]="hits().length"
            (zoom)="zoomToFeature()"
            (table)="openTable()"
            (step)="step($event)"
            (closed)="close()"
          />
        </div>
      }
      <div class="absolute top-3 right-3 flex w-64 max-w-[calc(100%-24px)] flex-col gap-2">
        @if (download()) {
          <section
            class="flex flex-col gap-2 rounded-[12px] border border-line bg-surface/95 px-3 py-2 text-[0.8125rem] shadow-lg"
            [attr.aria-label]="t('Download latest')"
          >
            <label class="font-semibold" for="latest-format">{{ t('Format') }}</label>
            <select
              id="latest-format"
              [disabled]="exporting()"
              (change)="format.set($any($event.target).value)"
            >
              @for (item of formats; track item.value) {
                <option [value]="item.value" [selected]="item.value === format()">
                  {{ t.any(item.label) }}
                </option>
              }
            </select>
            @for (layer of layers(); track layer.id) {
              <button
                type="button"
                class="btn-primary"
                [disabled]="exporting()"
                (click)="downloadLatest(layer)"
              >
                {{
                  exporting()
                    ? t('Preparing…')
                    : layers().length > 1
                      ? t('Download {0}', layer.name)
                      : t('Download')
                }}
              </button>
            }
            @if (exportError()) {
              <p class="field-error" role="alert">{{ t.any(exportError()) }}</p>
            }
          </section>
        }
        <section
          class="flex items-center gap-2 rounded-[12px] border border-line bg-surface/95 px-3 py-2 text-[0.8125rem] shadow-lg"
          [attr.aria-label]="t('Scheme')"
        >
          <input
            type="checkbox"
            class="size-4 flex-none accent-accent"
            id="file-scheme"
            [checked]="schemeShown()"
            (change)="setSchemeShown($any($event.target).checked)"
          />
          <label class="min-w-0 flex-1 cursor-pointer truncate" for="file-scheme">
            <span class="font-semibold">{{ t('Scheme') }}</span>
            @if (dataset().nodeName) {
              · {{ dataset().nodeName }}
            }
          </label>
        </section>
        @if (villageFiles().length > 0) {
          <section
            class="w-full rounded-[12px] border border-line bg-surface/95 text-[0.8125rem] shadow-lg"
            [attr.aria-label]="t('Villages')"
          >
            <button
              type="button"
              class="flex w-full items-center gap-2 px-3 py-2 text-left"
              aria-controls="file-villages"
              [attr.aria-expanded]="villagesOpen()"
              (click)="villagesOpen.set(!villagesOpen())"
            >
              <span class="flex-1 font-semibold">{{ t('Villages') }}</span>
              <span class="text-xs text-muted">{{ t('{0} shown', shownVillageCount()) }}</span>
              <span class="text-xs text-muted" aria-hidden="true">{{
                villagesOpen() ? '▲' : '▼'
              }}</span>
            </button>
            @if (villagesOpen()) {
              <div id="file-villages" class="flex flex-col gap-1.5 border-t border-line px-3 py-2">
                <div class="flex gap-1.5">
                  <button type="button" class="btn-sm" (click)="setAllVillages(true)">
                    {{ t('Show all') }}
                  </button>
                  <button type="button" class="btn-sm" (click)="setAllVillages(false)">
                    {{ t('Hide all') }}
                  </button>
                </div>
                <ul class="max-h-56 overflow-y-auto">
                  @for (village of villageFiles(); track village.id) {
                    <li class="flex items-center gap-2 py-1">
                      <input
                        type="checkbox"
                        class="size-4 flex-none accent-accent"
                        [id]="'file-village-' + village.id"
                        [checked]="!hiddenVillages().has(village.id)"
                        (change)="setVillageShown(village.id, $any($event.target).checked)"
                      />
                      <label
                        class="min-w-0 flex-1 cursor-pointer truncate"
                        [for]="'file-village-' + village.id"
                        >{{ village.name }}</label
                      >
                      <button
                        type="button"
                        class="rounded-md px-2 py-0.5 text-xs font-medium text-accent-ink hover:bg-tint"
                        [attr.aria-label]="t('Zoom to {0}', village.name)"
                        (click)="zoomToVillage(village)"
                      >
                        {{ t('Zoom to') }}
                      </button>
                    </li>
                  }
                </ul>
              </div>
            }
          </section>
        }
        @if (colours(); as colours) {
          <section
            class="flex flex-col gap-1 rounded-[12px] border border-line bg-surface/95 px-3 py-2 text-xs shadow-lg"
            [attr.aria-label]="t('Surveyed plots')"
          >
            <span class="flex items-center gap-2">
              <span
                class="size-3 flex-none rounded-sm"
                [style.background]="colours.approved"
                aria-hidden="true"
              ></span>
              {{ t('Survey approved') }}
            </span>
            <span class="flex items-center gap-2">
              <span
                class="size-3 flex-none rounded-sm"
                [style.background]="colours.waiting"
                aria-hidden="true"
              ></span>
              {{ t('Survey waiting for review') }}
            </span>
          </section>
        }
      </div>
      <div
        role="presentation"
        class="absolute right-3 bottom-8"
        (keydown.escape)="basemapOpen.set(false)"
      >
        <button
          type="button"
          class="map-btn !w-auto gap-2 px-3 text-[0.8125rem] font-semibold"
          aria-haspopup="true"
          [attr.aria-expanded]="basemapOpen()"
          (click)="basemapOpen.set(!basemapOpen())"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14" />
          </svg>
          {{ t('Basemap') }}
        </button>
        @if (basemapOpen()) {
          <fieldset
            class="absolute right-0 bottom-12 z-10 flex w-60 flex-col gap-0.5 rounded-[12px] border border-line bg-surface p-2 text-[0.8125rem] shadow-[var(--shadow-pop)]"
          >
            <legend class="sr-only">{{ t('Basemap') }}</legend>
            @for (item of pickableBasemaps(); track item.code) {
              <label
                class="flex min-h-9 cursor-pointer items-center gap-2 rounded-lg px-2 hover:bg-tint"
              >
                <input
                  type="radio"
                  name="file-basemap"
                  class="accent-accent"
                  [checked]="basemap() === item.code"
                  (change)="chooseBasemap(item.code)"
                />
                {{ item.name }}
              </label>
            }
            <label
              class="flex min-h-9 cursor-pointer items-center gap-2 rounded-lg px-2 hover:bg-tint"
            >
              <input
                type="radio"
                name="file-basemap"
                class="accent-accent"
                [checked]="basemap() === null"
                (change)="chooseBasemap(null)"
              />
              {{ t('No basemap') }}
            </label>
          </fieldset>
        }
      </div>
      @if (message()) {
        <p
          class="absolute inset-x-0 top-3 mx-auto w-fit rounded-lg bg-surface/95 px-3 py-1 text-sm shadow-sm"
        >
          {{ message() }}
        </p>
      }
    </div>
    @if (tableLayer(); as layer) {
      <div class="h-[40%] min-h-52 flex-none border-t-2 border-accent">
        <app-attribute-table
          [layer]="layer"
          [selectedId]="detail()?.id ?? null"
          (picked)="pick($event)"
          (filtered)="onFiltered($event)"
          (closed)="closeTable()"
        />
      </div>
    }
  `,
})
export class DatasetMap implements AfterViewInit {
  readonly dataset = input.required<Dataset>();
  /** Shows the download of the file's latest data: approved survey changes included. */
  readonly download = input(false);
  protected readonly t = t;
  protected readonly formats = EXPORT_FORMATS;
  private readonly api = inject(GisService);
  private readonly survey = inject(SurveyService);
  /** The colours of surveyed plots (approved, waiting for review); none from an older API, so plots keep their style. */
  protected readonly colours = signal<SurveyColours | null>(null);
  protected readonly format = linkedSignal<ExportFormat>(
    () => SAME_FORMAT[this.dataset().sourceFormat ?? ''] ?? 'shp',
  );
  protected readonly exporting = signal(false);
  protected readonly exportError = signal('');
  protected readonly basemaps = signal<Basemap[]>([]);
  protected readonly basemap = signal<string | null>(null);
  protected readonly basemapOpen = signal(false);
  protected readonly pickableBasemaps = computed(() =>
    this.basemaps().filter((basemap) => basemap.kind !== 'TERRAIN'),
  );
  /** Whether the layers of the file's scheme are drawn. */
  protected readonly schemeShown = signal(true);
  private readonly createEngine = inject(MAP_ENGINE);
  private readonly host = viewChild.required<ElementRef<HTMLDivElement>>('map');
  protected readonly message = signal('');
  protected readonly hits = signal<Hit[]>([]);
  protected readonly index = signal(0);
  protected readonly detail = signal<FeatureDetail | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  /** The layers of the file itself. */
  protected readonly layers = signal<GisLayer[]>([]);
  /** The layers of the files of the villages this file lies in (drawn under the file's own). */
  protected readonly villageLayers = signal<GisLayer[]>([]);
  /** The villages the file lies in that have a file of their own, each shown or hidden from the panel. */
  protected readonly villageFiles = signal<VillageFile[]>([]);
  protected readonly hiddenVillages = signal<ReadonlySet<number>>(new Set());
  protected readonly villagesOpen = signal(true);
  protected readonly shownVillageCount = computed(
    () => this.villageFiles().filter((village) => !this.hiddenVillages().has(village.id)).length,
  );
  private readonly drawnLayers = computed(() => [...this.villageLayers(), ...this.layers()]);
  private readonly tableId = signal<number | null>(null);
  /** What the table of a layer filtered the map to; by layer. */
  private readonly filters = signal<Record<number, RuleCondition[]>>({});
  protected readonly tableLayer = computed(
    () => this.drawnLayers().find((layer) => layer.id === this.tableId()) ?? null,
  );
  protected readonly label = () => t('Map of {0}', this.dataset().name);

  private engine: MapEngine | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.engine?.destroy();
      // An answer that arrives after the map closed must find no map to draw on.
      this.engine = undefined;
    });
  }

  ngAfterViewInit(): void {
    const engine = this.createEngine(this.host().nativeElement, {
      onClick: (clicked) => {
        const open = new Set(
          [
            ...this.layers().filter(() => this.schemeShown()),
            ...this.villageLayers().filter((layer) => this.isShown(layer)),
          ].map((layer) => layer.id),
        );
        const hits = clicked.filter((hit) => open.has(hit.layerId));
        this.hits.set(hits);
        this.index.set(0);
        void this.show();
      },
    });
    this.engine = engine;
    const file = this.dataset();
    void Promise.all([
      this.api.basemaps(),
      this.api.layers(),
      this.api.datasets(),
      this.survey.mapColours().catch(() => null),
      engine.ready,
    ])
      .then(([basemaps, layers, datasets, colours]) => {
        if (this.engine !== engine) return;
        engine.setBasemaps(basemaps, null);
        this.basemaps.set(basemaps);
        this.basemap.set(engine.basemap);
        this.layers.set(layers.filter((layer) => layer.datasetId === file.id));
        const villageIds = new Set(file.villages.map((village) => village.id));
        const villageFiles = new Set(
          datasets
            .filter((row) => row.ownerVillageId !== null && villageIds.has(row.ownerVillageId))
            .map((row) => row.id),
        );
        this.villageLayers.set(layers.filter((layer) => villageFiles.has(layer.datasetId)));
        // A village's file is loaded when it is ticked: the file opens with none of them drawn.
        this.villageFiles.set(
          datasets
            .filter((row) => row.ownerVillageId !== null && villageIds.has(row.ownerVillageId))
            .map((row) => ({
              id: row.ownerVillageId!,
              name: file.villages.find((village) => village.id === row.ownerVillageId)!.name,
              bbox: row.bbox,
              layerIds: layers.filter((layer) => layer.datasetId === row.id).map((l) => l.id),
            })),
        );
        this.hiddenVillages.set(new Set(this.villageFiles().map((village) => village.id)));
        if (this.layers().length === 0) this.message.set(t('This file has no layers to show.'));
        if (colours)
          this.colours.set({ approved: colours.approvedColour, waiting: colours.waitingColour });
        this.draw();
        engine.fit(file.bbox);
        this.markSurveyed(engine);
      })
      .catch(() => this.message.set(t('The map could not be loaded.')));
  }

  protected chooseBasemap(code: string | null): void {
    this.basemap.set(code);
    this.engine?.setBasemap(code);
  }

  protected setVillageShown(id: number, on: boolean): void {
    this.hiddenVillages.update((hidden) => {
      const next = new Set(hidden);
      if (on) next.delete(id);
      else next.add(id);
      return next;
    });
    this.draw();
    // Ticking a village loads its file and takes the map there.
    const village = this.villageFiles().find((item) => item.id === id);
    if (on && village) this.zoomToVillage(village);
  }

  protected setAllVillages(on: boolean): void {
    this.hiddenVillages.set(on ? new Set() : new Set(this.villageFiles().map((v) => v.id)));
    this.draw();
    if (on) this.fitVillages(this.villageFiles());
  }

  protected zoomToVillage(village: VillageFile): void {
    this.fitVillages([village]);
  }

  /** The map goes to the files of these villages together. */
  private fitVillages(villages: VillageFile[]): void {
    const boxes = villages.flatMap((village) => (village.bbox ? [village.bbox] : []));
    if (boxes.length === 0) return;
    this.engine?.fit([
      Math.min(...boxes.map((box) => box[0])),
      Math.min(...boxes.map((box) => box[1])),
      Math.max(...boxes.map((box) => box[2])),
      Math.max(...boxes.map((box) => box[3])),
    ]);
  }

  /** A layer of a hidden village is not drawn or clicked. */
  private isShown(layer: GisLayer): boolean {
    const village = this.villageFiles().find((v) => v.layerIds.includes(layer.id));
    return !village || !this.hiddenVillages().has(village.id);
  }

  protected setSchemeShown(on: boolean): void {
    this.schemeShown.set(on);
    this.draw();
    // Ticking the scheme draws its file again and takes the map there.
    if (on) this.engine?.fit(this.dataset().bbox);
  }

  protected step(by: 1 | -1): void {
    const count = this.hits().length;
    this.index.set((this.index() + by + count) % count);
    void this.show();
  }

  protected close(): void {
    this.hits.set([]);
    this.engine?.highlight([]);
  }

  protected zoomToFeature(): void {
    const bbox = this.detail()?.bbox;
    this.engine?.fitFeature(bbox ?? null);
  }

  protected openTable(): void {
    const layerId = this.detail()?.layerId;
    if (layerId === undefined) return;
    this.tableId.set(layerId);
    // The map fills the space that is left.
    setTimeout(() => this.engine?.map.resize());
  }

  protected closeTable(): void {
    const id = this.tableId();
    this.tableId.set(null);
    if (id !== null) this.setFilters(id, []);
    setTimeout(() => this.engine?.map.resize());
  }

  protected onFiltered(event: { filters: RuleCondition[]; onMap: boolean }): void {
    const id = this.tableId();
    if (id !== null) this.setFilters(id, event.onMap ? event.filters : []);
  }

  /** A row of the table was chosen: the map goes to the feature and shows its attributes. */
  protected async pick(featureId: number): Promise<void> {
    const layerId = this.tableId();
    if (layerId === null) return;
    this.hits.set([{ layerId, featureId }]);
    this.index.set(0);
    await this.show();
    this.zoomToFeature();
  }

  /** The whole file as it is now: approved survey changes to values and shapes included. */
  protected async downloadLatest(layer: GisLayer): Promise<void> {
    this.exporting.set(true);
    this.exportError.set('');
    try {
      await this.api.export(layer.id, this.format());
    } catch (error) {
      this.exportError.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    } finally {
      this.exporting.set(false);
    }
  }

  /** Surveyed plots take the configured colours, from a small list per layer; every other plot keeps its style. */
  private markSurveyed(engine: MapEngine): void {
    if (!this.colours()) return;
    for (const layer of this.drawnLayers()) {
      void this.api.surveyStatus(layer.id).then(
        (status) => this.engine === engine && engine.setSurveyed(layer.id, status),
        () => undefined,
      );
    }
  }

  private setFilters(layerId: number, filters: RuleCondition[]): void {
    this.filters.update((all) => ({ ...all, [layerId]: filters }));
    this.draw();
  }

  /** What each layer was last handed to the map as, and from what: an unchanged layer keeps its object, so the map skips it. */
  private readonly drawn = new Map<number, { from: unknown[]; engine: EngineLayer }>();
  private draw(): void {
    this.engine?.setLayers(
      this.drawnLayers().map((layer, index): EngineLayer => {
        const filters = this.filters()[layer.id] ?? NO_FILTERS;
        const shown = this.villageLayers().includes(layer)
          ? this.isShown(layer)
          : this.schemeShown();
        const from = [layer, filters, shown, this.colours(), index];
        const before = this.drawn.get(layer.id);
        if (before?.from.every((part, at) => part === from[at])) return before.engine;
        const engine: EngineLayer = {
          id: layer.id,
          geometryType: layer.geometryType,
          style: { ...layer.style, visible: shown },
          attributes: layer.attributes,
          surveyColours: this.colours(),
          version: layer.version,
          bbox: layer.bbox,
          zOrder: index + 1,
          visible: shown,
          opacity: 1,
          filter: filterExpression(filters, layer.attributes),
          extraAttributes: filters.map((filter) => filter.attribute),
        };
        this.drawn.set(layer.id, { from, engine });
        return engine;
      }),
    );
  }

  /** The attributes of the feature that was clicked; the map marks it. */
  private async show(): Promise<void> {
    const hit = this.hits()[this.index()];
    if (!hit) {
      this.close();
      return;
    }
    this.engine?.highlight([hit]);
    this.loading.set(true);
    this.error.set('');
    // Only the answer for the hit shown now counts: an older one arriving late changes nothing.
    const current = () => this.hits()[this.index()] === hit;
    try {
      const feature = await this.api.feature(hit.layerId, hit.featureId);
      if (current()) this.detail.set(feature);
    } catch (error) {
      if (!current()) return;
      this.detail.set(null);
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    } finally {
      if (current()) this.loading.set(false);
    }
  }
}
