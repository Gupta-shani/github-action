import { BackButton } from '../../../shared/components/back-button';
import {
  type AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { errorMessage } from '../../../core/api-error';
import { AuthService } from '../../../core/services/auth.service';
import { AttributeTable } from '../components/attribute-table/attribute-table';
import { FeaturePanel } from '../components/feature-panel/feature-panel';
import {
  type ChangeStart,
  type FileChoice,
  PlotChange,
} from '../components/plot-change/plot-change';
import { type MapRights, SurveyService } from '../../../core/services/survey.service';
import {
  COORDINATE_FORMATS,
  type CoordinateFormat,
  type Position,
  formatArea,
  formatCoordinate,
  formatLength,
  parseLatLon,
} from '../../../shared/map/geo-math';
import {
  type Basemap,
  type Bbox,
  type Dataset,
  type FeatureDetail,
  GisService,
  type GisLayer,
  saveBlob,
} from '../../../core/services/gis.service';
import {
  type EngineLayer,
  type Hit,
  MAP_ENGINE,
  type MapEngine,
  type Measurement,
} from '../../../shared/map/map-engine';
import { MapState } from '../lib/map-state';
import { filterExpression, legend, type SurveyColours } from '../../../shared/map/style-compiler';
import type { RuleCondition } from '../../../shared/map/style.model';
import type { PaddingOptions } from 'maplibre-gl';
import { t } from '../../../core/i18n';

/** How a layer is shown to this person now: the saved style, plus what they switched and filtered themselves. */
interface SearchResult {
  layerId: number;
  layerName: string;
  featureId: number;
  text: string;
}

interface LayerView {
  layer: GisLayer;
  visible: boolean;
  opacity: number;
  filters: RuleCondition[];
}

/** What is remembered when the person chose to see no basemap at all. */
const NO_BASEMAP = 'none';
/** How often an open map checks the layers for a style or data changed elsewhere (another tab, person or the app). */
const LAYER_REFRESH_MS = 20_000;
const SEARCH_MIN_CHARS = 2;
const SEARCH_DELAY_MS = 300;

/** The distinct places (code and name) of some files, by name. */
function places(
  files: Dataset[],
  of: (file: Dataset) => [number | null, string | null],
): { cd: number; name: string }[] {
  const found = new Map<number, string>();
  for (const file of files) {
    const [cd, name] = of(file);
    if (cd !== null) found.set(cd, name ?? String(cd));
  }
  return [...found]
    .map(([cd, name]) => ({ cd, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The map: every GIS layer the person may see, over a basemap of their choice, with the tools to look into them. */
@Component({
  selector: 'app-map',
  imports: [BackButton, RouterLink, AttributeTable, FeaturePanel, PlotChange],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './map.html',
  host: { class: 'flex min-h-0 flex-1 flex-col' },
})
export class MapPage implements AfterViewInit {
  protected readonly t = t;
  private readonly api = inject(GisService);
  private readonly auth = inject(AuthService);
  private readonly saved = inject(MapState);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly container = viewChild.required<ElementRef<HTMLDivElement>>('map');
  private readonly frame = viewChild.required<ElementRef<HTMLDivElement>>('frame');
  private readonly createEngine = inject(MAP_ENGINE);
  private readonly survey = inject(SurveyService);
  private readonly plotChange = viewChild(PlotChange);
  protected engine: MapEngine | undefined;

  protected readonly formats = COORDINATE_FORMATS;
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly views = signal<LayerView[]>([]);
  /** The colours surveyed plots are drawn in (Configuration → Colour configuration). */
  protected readonly surveyColours = signal<SurveyColours | null>(null);
  protected readonly basemaps = signal<Basemap[]>([]);
  protected readonly basemap = signal<string | null>(null);
  protected readonly panelOpen = signal(true);
  protected readonly basemapOpen = signal(false);
  protected readonly legendOpen = signal<number[]>([]);
  protected readonly threeD = signal(false);
  protected readonly fullscreen = signal(false);
  protected readonly pointer = signal<Position | null>(null);
  protected readonly zoom = signal(0);
  protected readonly coordinateFormat = signal<CoordinateFormat>('dd');
  protected readonly measurement = signal<Measurement | null>(null);
  protected readonly tableLayerId = signal<number | null>(null);
  protected readonly orderChanged = signal(false);
  protected readonly toolsOpen = signal(true);
  protected readonly identifyOn = signal(true);
  protected readonly searchTerm = signal('');
  protected readonly searching = signal(false);
  protected readonly searchResults = signal<SearchResult[] | null>(null);
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  private searchRun = 0;

  protected readonly hits = signal<Hit[]>([]);
  protected readonly hitIndex = signal(0);
  protected readonly detail = signal<FeatureDetail | null>(null);
  protected readonly detailLoading = signal(false);
  protected readonly detailError = signal('');

  /** Changing plots on the map (survey_plot.UPDATE): where it is allowed, and the change open now. */
  private readonly rights = signal<MapRights>({ layers: [], numbersHidden: [], outside: [] });
  protected readonly plotEdit = signal<ChangeStart | null>(null);
  /** The clicked plot may be divided or joined: its layer allows it and has areas. */
  protected readonly canChangeDetail = computed(() => {
    const layerId = this.detail()?.layerId;
    return (
      layerId !== undefined &&
      this.rights().layers.includes(layerId) &&
      this.views().some(({ layer }) => layer.id === layerId && layer.geometryType === 'POLYGON')
    );
  });
  /** Divide and join need typed plot numbers: not where the plot number is hidden from the person. */
  protected readonly numbersShown = computed(
    () => !this.rights().numbersHidden.includes(this.detail()?.layerId ?? -1),
  );
  /** The plots a new plot's corners snap to: every file with areas shown on the map (the scheme's and its villages', not those hidden). */
  protected readonly snapLayers = computed(() =>
    this.shownViews()
      .filter(({ layer, visible }) => visible && layer.geometryType === 'POLYGON')
      .map(({ layer }) => layer.id),
  );
  /** Where a new plot may go in the chosen scheme: its files with areas that allow it, or outside every file. */
  protected readonly newPlotFiles = computed((): FileChoice[] => {
    const { layers: allowed, numbersHidden } = this.rights();
    const files: FileChoice[] = this.shownViews()
      .filter(
        ({ layer }) =>
          layer.geometryType === 'POLYGON' &&
          !layer.village &&
          allowed.includes(layer.id) &&
          !numbersHidden.includes(layer.id),
      )
      .map(({ layer }) => ({ layerId: layer.id, schemeCd: null, name: layer.name }));
    const outside = this.rights().outside.find((place) => place.nodeCd === this.schemeCd());
    return outside ? [...files, { layerId: null, schemeCd: outside.schemeCd, name: '' }] : files;
  });

  /** The zone and scheme chosen above the layers: only their files are drawn, with their villages' files. Null is everything. */
  protected readonly datasets = signal<Dataset[]>([]);
  protected readonly zoneCd = signal<number | null>(null);
  protected readonly schemeCd = signal<number | null>(null);
  protected readonly zones = computed(() =>
    places(this.datasets(), (file) => [file.zoneCd, file.zoneName]),
  );
  protected readonly schemes = computed(() =>
    places(
      this.datasets().filter(
        (file) =>
          file.ownerVillageId === null && (this.zoneCd() === null || file.zoneCd === this.zoneCd()),
      ),
      (file) => [file.nodeCd, file.nodeName],
    ),
  );
  /**
   * The files of the chosen scheme, and the files of the villages they lie in (drawn under the scheme's); until a scheme
   * is chosen, none.
   */
  protected readonly scopeFiles = computed(() => {
    const scheme = this.datasets().filter((file) => file.nodeCd === this.schemeCd());
    const villages = new Set(scheme.flatMap((file) => file.villages.map((village) => village.id)));
    return new Set([
      ...scheme.map((file) => file.id),
      ...this.datasets()
        .filter((file) => file.ownerVillageId !== null && villages.has(file.ownerVillageId))
        .map((file) => file.id),
    ]);
  });
  protected readonly pickableBasemaps = computed(() =>
    this.basemaps().filter((basemap) => basemap.kind !== 'TERRAIN'),
  );
  protected readonly shownViews = computed(() => {
    const files = this.scopeFiles();
    return this.views().filter(({ layer }) => files.has(layer.datasetId));
  });
  /** The files of the villages brought with the chosen scheme, each shown or hidden from the panel. */
  protected readonly villageViews = computed(() =>
    this.shownViews().filter(({ layer }) => layer.village),
  );
  /** The files of the chosen scheme itself. */
  protected readonly schemeViews = computed(() =>
    this.shownViews().filter(({ layer }) => !layer.village),
  );
  /** Every file of the chosen scheme, by name, for its row in the layer list (one name per file, each once). */
  protected readonly schemeFiles = computed(() =>
    [...new Set(this.schemeViews().map((view) => view.layer.datasetName))].join(', '),
  );
  protected readonly schemeVisible = computed(() =>
    this.schemeViews().some((view) => view.visible),
  );
  protected readonly tableLayer = computed(
    () => this.views().find(({ layer }) => layer.id === this.tableLayerId())?.layer ?? null,
  );
  protected readonly canSaveOrder = computed(
    () => this.orderChanged() && this.views().every(({ layer }) => layer.canStyle),
  );
  protected readonly coordinate = computed(() => {
    const position = this.pointer();
    return position
      ? formatCoordinate(position, this.coordinateFormat())
      : 'Move the pointer over the map';
  });
  protected readonly measureText = computed(() => {
    const measured = this.measurement();
    if (!measured) return '';
    if (measured.points.length === 0) return t('Click on the map to add points');
    return measured.mode === 'area'
      ? measured.points.length < 3
        ? t('Add at least three points')
        : t('{0} · perimeter {1}', formatArea(measured.area), formatLength(measured.length))
      : measured.points.length < 2
        ? t('Add a second point')
        : formatLength(measured.length);
  });

  ngAfterViewInit(): void {
    const remembered = this.saved.read();
    this.panelOpen.set(remembered.panel ?? matchMedia('(min-width: 768px)').matches);
    const engine = this.createEngine(this.container().nativeElement, {
      onUnauthorized: () => void this.auth.refresh().then((ok) => ok && engine.reloadTiles()),
      onClick: (hits) => {
        if (this.plotEdit()?.kind === 'MERGE') void this.plotChange()?.toggleJoin(hits);
        else if (!this.plotEdit() && this.identifyOn()) this.identify(hits);
      },
      onDrawn: (geometry) => this.plotChange()?.drawn(geometry),
      onEdited: (geometry) => this.plotChange()?.edited(geometry),
      onDrawing: (points, pointer) => this.plotChange()?.drawing(points, pointer),
      onPointer: (position) => this.pointer.set(position),
      onMeasure: (measurement) => this.measurement.set(measurement),
      onMove: ({ zoom }) => {
        this.zoom.set(zoom);
        this.plotChange()?.viewChanged();
      },
    });
    this.engine = engine;
    const onFullscreen = () => this.fullscreen.set(document.fullscreenElement !== null);
    document.addEventListener('fullscreenchange', onFullscreen);
    const refresh = () => {
      if (document.visibilityState === 'visible') void this.refreshLayers();
    };
    const timer = setInterval(refresh, LAYER_REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    this.destroyRef.onDestroy(() => {
      clearInterval(timer);
      clearTimeout(this.searchTimer);
      document.removeEventListener('visibilitychange', refresh);
      document.removeEventListener('fullscreenchange', onFullscreen);
      engine.destroy();
      // An answer that arrives after the screen closed must find no map to draw on.
      this.engine = undefined;
    });
    void this.load(engine);
  }

  // ------------------------------------------------------------------------------------------------- layers

  protected legendOf(view: LayerView) {
    return legend(view.layer.style);
  }

  protected toggleLegend(id: number): void {
    this.legendOpen.update((open) =>
      open.includes(id) ? open.filter((other) => other !== id) : [...open, id],
    );
  }

  /** Ticking a village loads its file and takes the map there. */
  protected setVillageVisible(view: LayerView, visible: boolean): void {
    this.setVisible(view.layer.id, visible);
    if (visible) this.zoomTo(view.layer.bbox);
  }

  /** Ticking the scheme loads its files and takes the map to them. */
  protected setSchemeVisible(visible: boolean): void {
    const views = this.schemeViews();
    for (const { layer } of views) this.setVisible(layer.id, visible);
    const boxes = views.flatMap(({ layer }) => (layer.bbox ? [layer.bbox] : []));
    if (visible && boxes.length > 0) this.zoomTo(union(boxes));
  }

  protected setAllVillages(visible: boolean): void {
    for (const { layer } of this.villageViews()) this.setVisible(layer.id, visible);
  }

  protected setVisible(id: number, visible: boolean): void {
    this.change(id, { visible });
  }

  protected setOpacity(id: number, opacity: number): void {
    this.change(id, { opacity });
  }

  /**
   * Moves a layer up or down in the drawing order (the list shows the top layer first): it swaps places with its
   * neighbour in the list shown (the chosen scheme's layers), never with a hidden layer of another scheme.
   */
  protected move(id: number, direction: 1 | -1): void {
    const shown = this.shownViews();
    const near = shown[shown.findIndex((view) => view.layer.id === id) - direction];
    if (!near) return;
    const views = [...this.views()];
    const at = views.findIndex((view) => view.layer.id === id);
    const to = views.indexOf(near);
    if (at < 0) return;
    [views[at], views[to]] = [views[to]!, views[at]!];
    this.views.set(views);
    this.orderChanged.set(true);
    this.sync();
  }

  protected async saveOrder(): Promise<void> {
    try {
      await this.api.reorder(this.views().map((view) => view.layer.id));
      this.orderChanged.set(false);
      this.say('The layer order was saved for everyone.');
    } catch (error) {
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }

  protected zoomTo(bbox: Bbox | null): void {
    this.engine?.fit(bbox);
  }

  protected zoomToAll(): void {
    const boxes = this.views()
      .filter((view) => view.visible && view.layer.bbox)
      .map((view) => view.layer.bbox!);
    if (boxes.length === 0) return;
    this.engine?.fit([
      Math.min(...boxes.map((box) => box[0])),
      Math.min(...boxes.map((box) => box[1])),
      Math.max(...boxes.map((box) => box[2])),
      Math.max(...boxes.map((box) => box[3])),
    ]);
  }

  protected openTable(id: number): void {
    this.tableLayerId.set(id);
  }

  protected closeTable(): void {
    const id = this.tableLayerId();
    this.tableLayerId.set(null);
    if (id !== null) this.change(id, { filters: [] });
  }

  protected onFiltered(event: { filters: RuleCondition[]; onMap: boolean }): void {
    const id = this.tableLayerId();
    if (id !== null) this.change(id, { filters: event.onMap ? event.filters : [] });
  }

  // ------------------------------------------------------------------------------------------------- zone and scheme

  protected chooseZone(cd: number | null): void {
    this.zoneCd.set(cd);
    this.schemeCd.set(null);
    this.applyScope();
  }

  protected chooseScheme(cd: number | null): void {
    this.schemeCd.set(cd);
    this.applyScope();
  }

  /** Shows the layers of the chosen files alone and goes to them: all from what is already loaded. */
  private applyScope(): void {
    const files = this.scopeFiles();
    this.views.update((views) =>
      views.map((view) => ({ ...view, visible: files.has(view.layer.datasetId) })),
    );
    this.sync();
    const boxes = this.views()
      .filter((view) => view.visible && view.layer.bbox)
      .map((view) => view.layer.bbox!);
    if (boxes.length > 0) this.engine?.fit(union(boxes));
  }

  // ------------------------------------------------------------------------------------------------- tools

  protected togglePanel(): void {
    this.panelOpen.update((open) => !open);
    this.saved.patch({ panel: this.panelOpen() });
    // The map fills the space the panel freed (or gave up).
    setTimeout(() => this.engine?.map.resize());
  }

  protected chooseBasemap(code: string | null): void {
    this.basemap.set(code);
    this.engine?.setBasemap(code);
    this.saved.patch({ basemap: code ?? NO_BASEMAP });
  }

  protected zoomBy(delta: number): void {
    this.engine?.map.easeTo({ zoom: this.engine.map.getZoom() + delta, duration: 180 });
  }

  protected resetNorth(): void {
    this.engine?.map.easeTo({ bearing: 0, pitch: this.threeD() ? 55 : 0, duration: 300 });
  }

  protected toggle3D(): void {
    this.threeD.update((on) => !on);
    const engine = this.engine;
    engine?.set3D(this.threeD());
    // Tilted, a view of the whole world is only a flat strip under a dark sky: 3D starts from the shown layers.
    if (engine && this.threeD() && engine.map.getZoom() < 12) {
      const boxes = this.views()
        .filter((view) => view.visible && view.layer.bbox)
        .map((view) => view.layer.bbox!);
      if (boxes.length > 0) engine.fit(union(boxes));
      else engine.flyTo(engine.map.getCenter().toArray() as Position, 14);
    }
  }

  protected toggleFullscreen(): void {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void this.frame()
        .nativeElement.requestFullscreen()
        .catch(() => this.say('The browser did not allow full screen.'));
    }
  }

  protected measure(mode: 'distance' | 'area'): void {
    const next = this.measurement()?.mode === mode ? null : mode;
    this.engine?.measure(next);
  }

  protected undoMeasure(): void {
    this.engine?.undoMeasurePoint();
  }

  protected stopMeasure(): void {
    this.engine?.measure(null);
  }

  protected locate(): void {
    if (!navigator.geolocation) {
      this.say('This browser cannot tell its location.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => this.engine?.flyTo([coords.longitude, coords.latitude], 15),
      () => this.say('Your location is not available. Allow location access in the browser.'),
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  }

  protected goTo(input: HTMLInputElement): void {
    const position = parseLatLon(input.value);
    if (!position) {
      this.say('Type a latitude and a longitude, for example 26.8467, 80.9462');
      return;
    }
    this.engine?.flyTo(position, 15);
  }

  protected async saveImage(): Promise<void> {
    const image = await this.engine?.snapshot();
    if (image) {
      saveBlob(image, 'map.png');
    } else {
      this.say('The map image could not be made.');
    }
  }

  // ------------------------------------------------------------------------------------------------- feature information

  protected stepHit(direction: 1 | -1): void {
    const count = this.hits().length;
    this.hitIndex.update((index) => (index + direction + count) % count);
    void this.showHit();
  }

  /** The cursor tool: while off, clicking the map does not open feature information. */
  protected toggleIdentify(): void {
    this.identifyOn.update((on) => !on);
    if (!this.identifyOn()) this.closeDetail();
  }

  protected closeDetail(): void {
    this.hits.set([]);
    this.detail.set(null);
    this.detailError.set('');
    this.engine?.highlight([]);
  }

  protected zoomToDetail(): void {
    const feature = this.detail();
    this.engine?.fitFeature(feature?.bbox ?? null, this.besidePanel());
  }

  /** Room for the feature panel: beside it on a wide screen; on a phone the panel sits below the map. */
  private besidePanel(): PaddingOptions {
    if (matchMedia('(min-width: 480px)').matches)
      return { top: 70, bottom: 60, right: 70, left: 420 };
    // Below: the panel (at most 55% of the map, 48 px off its foot) and the "Go to" box above.
    const height = this.container().nativeElement.clientHeight;
    const bottom = Math.min(Math.round(height * 0.55) + 60, Math.max(0, height - 210));
    return { top: 130, bottom, right: 60, left: 20 };
  }

  protected openDetailTable(): void {
    const feature = this.detail();
    if (feature) this.openTable(feature.layerId);
  }

  /** A row of the attribute table was chosen: the map goes to the feature. */
  protected async pick(featureId: number): Promise<void> {
    const layerId = this.tableLayerId();
    if (layerId === null) return;
    this.hits.set([{ layerId, featureId }]);
    this.hitIndex.set(0);
    await this.showHit();
    this.zoomToDetail();
  }

  /** Suggests matches as the person types: once typing pauses, with at least 2 characters. */
  protected onSearchInput(value: string): void {
    this.searchTerm.set(value);
    this.searchResults.set(null);
    this.searchRun++;
    this.searching.set(false);
    clearTimeout(this.searchTimer);
    if (value.trim().length >= SEARCH_MIN_CHARS) {
      this.searchTimer = setTimeout(() => void this.searchAttributes(), SEARCH_DELAY_MS);
    }
  }

  /** Looks for the text in the attributes of every shown layer and lists the features that match. */
  protected async searchAttributes(): Promise<void> {
    clearTimeout(this.searchTimer);
    const term = this.searchTerm().trim();
    const run = ++this.searchRun;
    if (!term) {
      this.searchResults.set(null);
      return;
    }
    this.searching.set(true);
    try {
      const layers = this.shownViews()
        .filter((view) => view.visible)
        .map((view) => view.layer);
      const pages = await Promise.all(
        layers.map((layer) =>
          this.api
            .features(layer.id, { limit: 10, offset: 0, search: term })
            .then((page) => page.rows.map((row) => ({ layer, row })))
            .catch(() => []),
        ),
      );
      // A newer search started while this one waited: its answer wins.
      if (run !== this.searchRun) return;
      this.searchResults.set(
        pages.flat().map(({ layer, row }) => ({
          layerId: layer.id,
          layerName: layer.name,
          featureId: row.id,
          text: Object.values(row.properties).slice(0, 4).join(' · '),
        })),
      );
    } finally {
      if (run === this.searchRun) this.searching.set(false);
    }
  }

  protected openResult(result: SearchResult): Promise<void> {
    return this.openFeature(result.layerId, result.featureId);
  }

  /** Shows one feature: highlighted, its details open, the map zoomed to it. */
  private async openFeature(layerId: number, featureId: number): Promise<void> {
    this.hits.set([{ layerId, featureId }]);
    this.hitIndex.set(0);
    await this.showHit();
    this.zoomToDetail();
  }

  private identify(clicked: Hit[]): void {
    // Every plot under the click: the scheme's, and those of the villages loaded with it.
    const hits = clicked;
    if (hits.length === 0) {
      this.closeDetail();
      return;
    }
    // Layers drawn on top first, as that is what the person clicked on.
    const rank = new Map(this.views().map((view, index) => [view.layer.id, index]));
    this.hits.set(
      [...hits].sort((a, b) => (rank.get(a.layerId) ?? 0) - (rank.get(b.layerId) ?? 0)),
    );
    this.hitIndex.set(0);
    void this.showHit();
  }

  private async showHit(): Promise<void> {
    const hit = this.hits()[this.hitIndex()];
    if (!hit) return;
    this.engine?.highlight([hit]);
    this.detailLoading.set(true);
    this.detailError.set('');
    // Only the answer for the hit shown now counts: an older one arriving late changes nothing.
    const current = () => this.hits()[this.hitIndex()] === hit;
    try {
      const feature = await this.api.feature(hit.layerId, hit.featureId);
      if (current()) this.detail.set(feature);
    } catch (error) {
      if (!current()) return;
      this.detail.set(null);
      this.detailError.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    } finally {
      if (current()) this.detailLoading.set(false);
    }
  }

  // ------------------------------------------------------------------------------------------------- plot changes

  /** Divide or join the plot whose information is open. */
  protected startChange(kind: 'SPLIT' | 'MERGE'): void {
    const feature = this.detail();
    if (!feature) return;
    this.stopMeasure();
    this.plotEdit.set({ kind, layerId: feature.layerId, featureId: feature.id });
    // Beside the panel, not under it: a plot to divide fills the view (lines are drawn across it); a plot to join keeps
    // its neighbours in sight. Zoom 18 left a house plot some 25 pixels wide, too small to cut.
    this.engine?.fit(feature.bbox, {
      maxZoom: kind === 'SPLIT' ? 20 : 19,
      padding: this.besidePanel(),
    });
  }

  protected addPlot(): void {
    this.stopMeasure();
    this.closeDetail();
    this.plotEdit.set({ kind: 'NEW_PLOT', layerId: null, featureId: null });
  }

  /** The change was saved: the map draws the files again with it. */
  protected async changeSaved(message: string): Promise<void> {
    this.plotEdit.set(null);
    this.closeDetail();
    this.say(message);
    try {
      const [layers, files] = await Promise.all([this.api.layers(), this.api.datasets()]);
      this.datasets.set(files);
      this.statusAsked.clear();
      const before = new Map(this.views().map((view) => [view.layer.id, view]));
      const scope = this.scopeFiles();
      this.views.set(
        layers.map((layer) => ({
          visible: scope.has(layer.datasetId),
          opacity: 1,
          filters: [],
          ...before.get(layer.id),
          layer,
        })),
      );
      this.sync();
    } catch (error) {
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }

  // ------------------------------------------------------------------------------------------------- internals

  /**
   * A style, label or data changed elsewhere (another tab or person, an approved survey) reaches this open map: only
   * the changed layers are handed to the map again, with the person's own visibility, opacity and filters kept. A layer
   * deleted elsewhere goes; a new one is added at the bottom, shown if its file is in the chosen scheme.
   */
  private async refreshLayers(): Promise<void> {
    if (this.loading() || this.plotEdit()) return;
    const fresh = await this.api.layers().catch(() => null);
    if (!fresh || !this.engine) return;
    const byId = new Map(fresh.map((layer) => [layer.id, layer]));
    const known = new Set(this.views().map((view) => view.layer.id));
    const added = fresh.filter((layer) => !known.has(layer.id));
    if (added.length) {
      // A new layer is usually a new file: the zone and scheme lists need it.
      const files = await this.api.datasets().catch(() => null);
      if (files) this.datasets.set(files);
    }
    const changed = (old: GisLayer, now: GisLayer) =>
      old.version !== now.version ||
      JSON.stringify([old.style, old.attributes]) !== JSON.stringify([now.style, now.attributes]);
    let any = added.length > 0;
    const views: LayerView[] = [];
    for (const view of this.views()) {
      const now = byId.get(view.layer.id);
      if (!now) {
        any = true;
        this.drawn.delete(view.layer.id);
        if (this.detail()?.layerId === view.layer.id) this.closeDetail();
        if (this.tableLayerId() === view.layer.id) this.tableLayerId.set(null);
        continue;
      }
      if (!changed(view.layer, now)) {
        views.push(view);
        continue;
      }
      any = true;
      views.push({ ...view, layer: now });
    }
    if (!any) return;
    const scope = this.scopeFiles();
    for (const layer of added)
      views.push({ layer, visible: scope.has(layer.datasetId), opacity: 1, filters: [] });
    this.views.set(views);
    this.statusAsked.clear();
    this.sync();
  }

  private async load(engine: MapEngine): Promise<void> {
    try {
      // The list of layers is shown the moment the API answers; the map draws them as soon as it is ready too.
      // The files are asked for at the same time but never hold the layers back.
      const extras = this.api.datasets().then(
        (files) => this.datasets.set(files),
        () => undefined,
      );
      // Where plots may be changed: only the plot tools wait for it.
      void this.survey.mapRights().then(
        (rights) => this.rights.set(rights),
        () => undefined,
      );
      // The colours of surveyed plots come with the layers (one small row), so the layers are drawn once, already
      // with them. Without them (an older API) every plot keeps its style.
      const [layers, basemaps, colours] = await Promise.all([
        this.api.layers(),
        this.api.basemaps(),
        this.survey.mapColours().catch(() => null),
      ]);
      if (colours)
        this.surveyColours.set({
          approved: colours.approvedColour,
          waiting: colours.waitingColour,
        });
      const remembered = this.saved.read();
      this.views.set(
        layers.map((layer) => ({
          layer,
          visible: false,
          opacity: 1,
          filters: [],
        })),
      );
      this.basemaps.set(basemaps);
      this.loading.set(false);
      await engine.ready;
      // The basemap the person chose last time, if it still exists; "none" is a choice too. Otherwise the default one.
      const known = basemaps.some(
        (basemap) => basemap.code === remembered.basemap && basemap.kind !== 'TERRAIN',
      );
      engine.setBasemaps(basemaps, known ? remembered.basemap! : null);
      if (remembered.basemap === NO_BASEMAP) engine.setBasemap(null);
      this.basemap.set(engine.basemap);

      // Nothing is drawn until a scheme is chosen. Arriving from "View on map" of a file, that is the file's scheme;
      // arriving from "Show on map" of a plot (?layer=&feature=), its file's scheme, with the plot opened.
      const query = this.route.snapshot.queryParamMap;
      const featureId = Number(query.get('feature'));
      const plotLayer =
        featureId > 0 ? layers.find((layer) => layer.id === Number(query.get('layer'))) : undefined;
      const dataset = plotLayer?.datasetId ?? Number(query.get('dataset'));
      if (dataset) {
        void extras.then(() => {
          const file = this.datasets().find((other) => other.id === dataset);
          if (!file) return;
          this.zoneCd.set(file.zoneCd);
          this.schemeCd.set(file.nodeCd);
          this.applyScope();
          if (plotLayer) void this.openFeature(plotLayer.id, featureId);
        });
      }
      this.sync();
      this.zoom.set(engine.map.getZoom());
    } catch (error) {
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    } finally {
      this.loading.set(false);
    }
  }

  private change(id: number, change: Partial<Omit<LayerView, 'layer'>>): void {
    this.views.update((views) =>
      views.map((view) => (view.layer.id === id ? { ...view, ...change } : view)),
    );
    this.sync();
  }

  /** Hands the map the layers as they should be drawn now. Unchanged layers keep their identity, so the map skips them. */
  private readonly drawn = new Map<
    number,
    { view: LayerView; index: number; engine: EngineLayer }
  >();
  private sync(): void {
    const views = this.views();
    const layers = views.map((view, index): EngineLayer => {
      const previous = this.drawn.get(view.layer.id);
      const zOrder = views.length - index;
      const surveyColours = this.surveyColours();
      if (
        previous &&
        previous.view === view &&
        previous.index === zOrder &&
        previous.engine.surveyColours === surveyColours
      )
        return previous.engine;
      const engine: EngineLayer = {
        id: view.layer.id,
        geometryType: view.layer.geometryType,
        style: view.layer.style,
        attributes: view.layer.attributes,
        surveyColours,
        version: view.layer.version,
        bbox: view.layer.bbox,
        zOrder,
        visible: view.visible,
        opacity: view.opacity,
        filter: filterExpression(view.filters, view.layer.attributes),
        extraAttributes: view.filters.map((filter) => filter.attribute),
      };
      this.drawn.set(view.layer.id, { view, index: zOrder, engine });
      return engine;
    });
    this.engine?.setLayers(layers);
    this.markSurveyed();
  }

  /** Layers whose surveyed plots were asked for: once per shown layer, again after a change was saved. */
  private readonly statusAsked = new Set<number>();
  /** Surveyed plots are marked from a small list per shown layer, not from the tiles, which so stay cached. */
  private markSurveyed(): void {
    if (!this.surveyColours()) return;
    for (const view of this.views()) {
      const id = view.layer.id;
      if (!view.visible || this.statusAsked.has(id)) continue;
      this.statusAsked.add(id);
      void this.api.surveyStatus(id).then(
        (status) => this.engine?.setSurveyed(id, status),
        () => this.statusAsked.delete(id),
      );
    }
  }

  private say(message: string): void {
    this.notice.set(message);
    setTimeout(() => this.notice() === message && this.notice.set(''), 5000);
  }
}

const union = (boxes: Bbox[]): Bbox => [
  Math.min(...boxes.map((box) => box[0])),
  Math.min(...boxes.map((box) => box[1])),
  Math.max(...boxes.map((box) => box[2])),
  Math.max(...boxes.map((box) => box[3])),
];
