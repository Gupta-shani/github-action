import { InjectionToken } from '@angular/core';
import type * as GeoJSON from 'geojson';
import {
  AttributionControl,
  type FilterSpecification,
  type GeoJSONSource,
  type LngLatBoundsLike,
  Map as MapLibreMap,
  type MapMouseEvent,
  type MapTouchEvent,
  type PaddingOptions,
  ScaleControl,
  setWorkerCount,
  setWorkerUrl,
} from 'maplibre-gl';
import { type Position, pathLength, ringArea } from './geo-math';
import {
  type Basemap,
  type Bbox,
  GIS_API,
  type GeometryType,
} from '../../core/services/gis.service';
import { HIGHLIGHT, MAP_FONT, type StyledLayer, compileLayer, layerIds } from './style-compiler';
import { drawShapesOnDemand } from './shape-images';
import { hitsOf } from './hits';
import { SnapIndex, type Snapped } from './snap';
import { type LayerStyle, styleAttributes } from './style.model';
import { tab, TAB_HEADER } from '../../core/tab-session';

// The worker files are copied next to the app by the build (angular.json), because the bundler renames everything else.
setWorkerUrl(new URL('maplibre/maplibre-gl-worker.mjs', document.baseURI).href);
// Tiles are decoded off the main thread. The library's default is few workers; a map with a dozen layers decodes
// around fifty tiles for every new view, so it gets as many as the machine reasonably has.
setWorkerCount(Math.max(2, Math.min(8, (navigator.hardwareConcurrency || 4) - 2)));

/** A GIS layer as the map draws it: the saved style plus what the person looking at the map chose for themselves. */
export interface EngineLayer extends StyledLayer {
  version: number;
  zOrder: number;
  visible: boolean;
  opacity: number;
  filter?: FilterSpecification | undefined;
  /** Where the layer has features: no tile is requested outside it. */
  bbox?: Bbox | null;
  /** Attributes the tiles must carry besides the ones the style reads (the ones a map filter compares). */
  extraAttributes?: string[];
}

export interface Hit {
  layerId: number;
  featureId: number;
}

export interface Measurement {
  mode: 'distance' | 'area';
  points: Position[];
  length: number;
  area: number;
}

/**
 * What the page shows while plots are changed: the plot as it was, the parts of a divide, the plots of a join, and what
 * breaks a rule (red: the part of a new plot over another plot or outside its file).
 */
export interface SketchShape {
  geometry: GeoJSON.Geometry;
  kind: 'old' | 'part' | 'keep' | 'join' | 'bad';
  label?: string;
}

type Area = GeoJSON.Polygon | GeoJSON.MultiPolygon;
type SurveyState = 'approved' | 'waiting';

export interface EngineOptions {
  /** The basemap's credit as a small fixed line, without the "i" button that opens and closes it (default: the button). */
  plainAttribution?: boolean;
  /** A tile was refused with 401: the page refreshes the session, then calls reloadTiles(). */
  onUnauthorized?: () => void;
  onClick?: (hits: Hit[], position: Position) => void;
  onPreviewClick?: (properties: Record<string, unknown> | null, position: Position) => void;
  onMove?: (state: { center: Position; zoom: number; bearing: number; pitch: number }) => void;
  onPointer?: (position: Position | null) => void;
  onMeasure?: (measurement: Measurement | null) => void;
  /** A shape was drawn (draw()): a polygon is then finished; lines go on, one after another. */
  onDrawn?: (geometry: GeoJSON.Polygon | GeoJSON.LineString) => void;
  /** The shape being edited (edit()) changed: after every corner moved, added or removed. */
  onEdited?: (geometry: Area) => void;
  /** While a shape is drawn: its corners so far and where the (snapped) pointer is, after every click and move. */
  onDrawing?: (points: Position[], pointer: Position | null) => void;
  view?: { center: Position; zoom: number } | undefined;
}

const API_ORIGIN = new URL(GIS_API, document.baseURI).href;
const INDIA: LngLatBoundsLike = [68, 6.5, 97.5, 35.7];
const PREVIEW = 'preview';
const MEASURE = 'measure';
const SKETCH = 'sketch';
const SKETCH_COLOR = '#1d4ed8';
/** A click this close (pixels) to the last point (or a polygon's first corner) ends the shape being drawn. */
const CLOSE_PX = 8;
/** How near (pixels) a corner or side of a plot pulls the pointer onto it: a fingertip gets more room. */
const SNAP_PX = { mouse: 10, touch: 16 };
const SNAP_COLOR = '#7c3aed';
const PREVIEW_COLOR = '#ea580c';
/** How far "zoom to" may go for one feature: close enough that a plot of a few metres fills the view. */
const FEATURE_MAX_ZOOM = 21;

/**
 * The map, for all three screens (viewer, upload preview, styling). It owns one MapLibre map and keeps three things
 * apart so that changing one never disturbs the others: the basemap (raster layers at the bottom), the GIS layers
 * (vector tiles from the API, each compiled from its style), and the tools on top (highlight, labels, measuring).
 */
export class MapEngine {
  readonly map: MapLibreMap;
  readonly ready: Promise<void>;
  private readonly layers = new Map<number, EngineLayer>();
  /** What is on the map for each layer, to leave unchanged layers alone. */
  private readonly drawn = new Map<number, { layer: EngineLayer; threeD: boolean }>();
  private readonly ownUrls = new Map<number, string>();
  /** Surveyed plots of each layer (feature id → state), kept here so a replaced source gets them back. */
  private readonly surveyed = new Map<number, Map<number, SurveyState>>();
  private basemaps: Basemap[] = [];
  private basemapCode: string | null = null;
  private threeD = false;
  private selected: Hit[] = [];
  private measuring: Measurement | null = null;
  private drawing: { kind: 'Polygon' | 'LineString'; points: Position[] } | null = null;
  /** The shape being edited: its polygons, each a list of open rings (no repeated last corner). */
  private editing: { multi: boolean; polygons: Position[][][] } | null = null;
  /** The corner being dragged; `mid` = a corner added from a mid-point (taken out again if it never moved). */
  private dragging: { p: number; r: number; i: number; mid: boolean; moved: boolean } | null = null;
  private shapes: SketchShape[] = [];
  /** Corners and sides to snap to while drawing or dragging a corner (setSnap), and what the pointer snapped to now. */
  private snapIndex: SnapIndex | null = null;
  private snapped: Snapped | null = null;
  /** Where the pointer is while a shape is drawn (the next corner if clicked). */
  private pointer: Position | null = null;
  private unauthorizedAt = 0;
  private pending = true;
  private destroyed = false;
  private readonly resizer: ResizeObserver;

  constructor(
    container: HTMLElement,
    private readonly options: EngineOptions,
  ) {
    this.map = new MapLibreMap({
      container,
      style: {
        version: 8,
        glyphs: `${API_ORIGIN}/layers/fonts/{fontstack}/{range}.pbf`,
        sources: {},
        layers: [
          { id: 'background', type: 'background', paint: { 'background-color': '#e8edf1' } },
        ],
      },
      ...(options.view
        ? { center: options.view.center, zoom: options.view.zoom }
        : { bounds: INDIA }),
      maxPitch: 75,
      attributionControl: false,
      dragRotate: true,
      // Only requests to our own API carry the session cookie and the tab id; a basemap server never sees them.
      transformRequest: (url) =>
        url.startsWith(API_ORIGIN)
          ? { url, credentials: 'include', headers: { [TAB_HEADER]: tab.id() } }
          : { url },
    });
    // The map follows its container: a panel opening beside it or a table below it changes the space it has.
    this.resizer = new ResizeObserver(() => this.map.resize());
    this.resizer.observe(container);
    this.map.addControl(
      new AttributionControl({ compact: !options.plainAttribution }),
      'bottom-right',
    );
    this.map.addControl(new ScaleControl({ maxWidth: 140, unit: 'metric' }), 'bottom-left');
    this.ready = new Promise((resolve) => {
      this.map.once('load', () => {
        if (this.destroyed) return;
        this.addToolLayers();
        resolve();
      });
    });
    drawShapesOnDemand(this.map);
    this.map.on('click', (event) => this.click(event));
    this.map.on('dblclick', (event) => {
      if (this.measuring || this.drawing) {
        event.preventDefault();
      }
    });
    this.map.on('mousemove', (event) => {
      this.options.onPointer?.([event.lngLat.lng, event.lngLat.lat]);
      if (this.dragging) {
        // The button was let go outside the window (no mouseup came): the drag ends here.
        if (event.originalEvent.buttons === 0) this.drop();
        else this.drag(event);
        return;
      }
      if (this.drawing) {
        this.pointer = this.pointerAt(event);
        this.drawSketch();
        this.options.onDrawing?.(this.drawing.points, this.pointer);
        return;
      }
      if (this.editing) {
        this.map.getCanvas().style.cursor = this.cornerAt(event) ? 'move' : '';
      } else if (!this.measuring && !this.drawing) {
        this.map.getCanvas().style.cursor =
          this.hitsAt(event).length > 0 || this.previewAt(event) ? 'pointer' : '';
      }
    });
    this.map.on('mouseout', () => {
      this.options.onPointer?.(null);
      if (this.drawing && this.pointer) {
        this.pointer = null;
        this.snapped = null;
        this.drawSketch();
        this.options.onDrawing?.(this.drawing.points, null);
      }
    });
    this.map.on('mousedown', (event) => {
      if (event.originalEvent.button === 0) this.grab(event);
    });
    this.map.on('mouseup', () => this.drop());
    // A finger drags a corner too (one finger; two pinch the map as usual).
    this.map.on('touchstart', (event) => {
      if (event.points.length === 1) this.grab(event);
    });
    this.map.on('touchmove', (event) => {
      if (this.dragging) this.drag(event);
    });
    this.map.on('touchend', () => this.drop());
    this.map.on('touchcancel', () => this.drop());
    // A right click on a corner removes it (a ring keeps at least three).
    this.map.on('contextmenu', (event) => {
      const corner = this.cornerAt(event);
      const ring = corner && !corner.mid ? this.editing!.polygons[corner.p]![corner.r]! : null;
      if (!ring || ring.length <= 3) return;
      event.preventDefault();
      ring.splice(corner!.i, 1);
      this.drawSketch();
      this.edited();
    });
    this.map.on('moveend', () => {
      const center = this.map.getCenter();
      this.options.onMove?.({
        center: [center.lng, center.lat],
        zoom: this.map.getZoom(),
        bearing: this.map.getBearing(),
        pitch: this.map.getPitch(),
      });
    });
    // "Everything asked for is drawn": tiles loaded, nothing moving. The page marks it on the element, which is what a
    // test (or a person with the developer tools) needs to time an action from the click to the finished picture.
    // Two marks on the element, for timing an action from the click to the picture (by hand in the developer
    // tools): "layers" = our own data for the view asked for is on screen; "map" (idle, below) = the
    // basemap from the internet has arrived too.
    const asked = () => {
      this.pending = true;
      container.dataset['layersBusy'] = '1';
    };
    this.map.on('movestart', asked);
    this.map.on('styledata', asked);
    this.map.on('render', () => {
      container.dataset['mapBusy'] = '1';
      const ready =
        !this.map.isMoving() && this.dataSources().every((id) => this.map.isSourceLoaded(id));
      if (!ready) {
        asked();
      } else if (this.pending) {
        this.pending = false;
        container.dataset['layersBusy'] = '0';
        container.dataset['layersDrawn'] = String(performance.now());
      }
    });
    this.map.on('idle', () => {
      container.dataset['mapBusy'] = '0';
      container.dataset['mapIdle'] = String(performance.now());
      container.dispatchEvent(new CustomEvent('map-idle'));
    });
    this.map.on('error', (event) => {
      const status = (event.error as { status?: number } | undefined)?.status;
      // The session ended while tiles were loading: once per burst, ask the page to check it.
      if (status === 401 && Date.now() - this.unauthorizedAt > 5000) {
        this.unauthorizedAt = Date.now();
        this.options.onUnauthorized?.();
      }
    });
  }

  destroy(): void {
    this.destroyed = true;
    this.resizer.disconnect();
    this.map.remove();
  }

  // ------------------------------------------------------------------------------------------------- basemaps

  /** The choices come from the API. Each is a raster layer under everything else; only one is visible. */
  setBasemaps(basemaps: Basemap[], current: string | null): void {
    this.basemaps = basemaps;
    const first = this.map.getStyle().layers.find((layer) => layer.id !== 'background')?.id;
    for (const basemap of basemaps) {
      if (basemap.kind === 'TERRAIN') {
        if (!this.map.getSource('terrain')) {
          this.map.addSource('terrain', {
            type: 'raster-dem',
            tiles: [basemap.url],
            tileSize: basemap.tileSize,
            maxzoom: basemap.maxZoom,
            encoding: basemap.encoding ?? 'terrarium',
            attribution: basemap.attribution,
          });
        }
        continue;
      }
      for (const [suffix, url] of [
        ['', basemap.url],
        ['-overlay', basemap.overlayUrl],
      ] as const) {
        const id = `basemap-${basemap.code}${suffix}`;
        if (!url || this.map.getSource(id)) continue;
        this.map.addSource(id, {
          type: 'raster',
          tiles: [url],
          tileSize: basemap.tileSize,
          maxzoom: basemap.maxZoom,
          attribution: basemap.attribution,
        });
        this.map.addLayer(
          { id, type: 'raster', source: id, layout: { visibility: 'none' } },
          first,
        );
      }
    }
    this.setBasemap(
      current ??
        basemaps.find((basemap) => basemap.isDefault)?.code ??
        basemaps.find((basemap) => basemap.kind !== 'TERRAIN')?.code ??
        null,
    );
  }

  /** Switching touches the raster layers only: the view, the GIS layers and the selection stay as they are. `null` = no basemap. */
  setBasemap(code: string | null): void {
    this.basemapCode = code;
    for (const basemap of this.basemaps) {
      for (const suffix of ['', '-overlay']) {
        const id = `basemap-${basemap.code}${suffix}`;
        if (this.map.getLayer(id)) {
          this.map.setLayoutProperty(id, 'visibility', basemap.code === code ? 'visible' : 'none');
        }
      }
    }
  }

  /** Shows one basemap that is not saved yet (the management screen tries an address before it is stored). `null` removes it. */
  tryBasemap(
    basemap: Pick<Basemap, 'url' | 'overlayUrl' | 'tileSize' | 'maxZoom' | 'attribution'> | null,
  ): void {
    for (const id of ['basemap-try-overlay', 'basemap-try']) {
      if (this.map.getLayer(id)) this.map.removeLayer(id);
      if (this.map.getSource(id)) this.map.removeSource(id);
    }
    if (!basemap) return;
    for (const [id, url] of [
      ['basemap-try', basemap.url],
      ['basemap-try-overlay', basemap.overlayUrl],
    ] as const) {
      if (!url) continue;
      this.map.addSource(id, {
        type: 'raster',
        tiles: [url],
        tileSize: basemap.tileSize,
        maxzoom: basemap.maxZoom,
        attribution: basemap.attribution,
      });
      this.map.addLayer({ id, type: 'raster', source: id });
    }
  }

  get basemap(): string | null {
    return this.basemapCode;
  }

  get hasTerrain(): boolean {
    return this.basemaps.some((basemap) => basemap.kind === 'TERRAIN');
  }

  // ------------------------------------------------------------------------------------------------- GIS layers

  /**
   * Makes the map show exactly these layers. Layers that did not change are not touched.
   *
   * Every layer has its own tile source. (One shared source for all layers was tried and measured: it saves requests,
   * but then any change to one layer makes the map read the tiles of all of them again; hiding a layer took 600 ms
   * instead of 25.) A source carries the layer's extent, so no tile is asked for where the layer has nothing.
   */
  setLayers(layers: EngineLayer[]): void {
    const wanted = new Set(layers.map((layer) => layer.id));
    for (const id of [...this.layers.keys()]) {
      if (!wanted.has(id)) this.dropLayer(id);
    }
    for (const layer of layers) {
      const source = layerIds(layer.id).source;
      const before = this.drawn.get(layer.id);
      this.layers.set(layer.id, layer);
      if (before?.layer === layer && before.threeD === this.threeD) continue;
      this.removeMapLayers(layer.id);
      const url = this.tileUrl(layer);
      // Other attributes in the tiles means other tiles: the source is replaced, so nothing drawn from the old ones stays.
      if (this.map.getSource(source) && this.ownUrls.get(layer.id) !== url)
        this.map.removeSource(source);
      if (!this.map.getSource(source)) {
        this.map.addSource(source, {
          type: 'vector',
          tiles: [url],
          minzoom: 0,
          maxzoom: 16,
          ...(layer.bbox ? { bounds: layer.bbox } : {}),
        });
        this.applySurveyed(layer.id, new Map());
      }
      this.ownUrls.set(layer.id, url);
      for (const spec of compileLayer(layer, {
        visible: layer.visible,
        opacity: layer.opacity,
        threeD: this.threeD,
        filter: layer.filter,
        source,
        sourceLayer: `l${layer.id}`,
      })) {
        this.map.addLayer(spec);
      }
      this.drawn.set(layer.id, { layer, threeD: this.threeD });
      this.applyHighlight(layer.id);
    }
    this.restack();
  }

  /**
   * Marks a layer's surveyed plots (feature-state "survey"), which the style colours. Only plots whose state changed
   * are touched; the tiles are not read again.
   */
  setSurveyed(layerId: number, status: { approved: number[]; waiting: number[] }): void {
    const before = this.surveyed.get(layerId) ?? new Map<number, SurveyState>();
    const next = new Map<number, SurveyState>();
    for (const id of status.approved) next.set(id, 'approved');
    for (const id of status.waiting) next.set(id, 'waiting');
    this.surveyed.set(layerId, next);
    this.applySurveyed(layerId, before);
  }

  /** After the session was refreshed: tiles that were refused are asked for again. */
  reloadTiles(): void {
    for (const id of this.dataSources()) {
      if (id !== PREVIEW) this.map.refreshTiles(id);
    }
  }

  /** 3D: the map tilts, the ground gets its relief (when an elevation service is configured) and polygons with a height rise. */
  set3D(on: boolean): void {
    this.threeD = on;
    if (this.map.getSource('terrain')) {
      this.map.setTerrain(on ? { source: 'terrain', exaggeration: 1.3 } : null);
    }
    this.map.easeTo({ pitch: on ? 55 : 0, bearing: on ? this.map.getBearing() : 0, duration: 350 });
    this.setLayers([...this.layers.values()]);
  }

  // ------------------------------------------------------------------------------------------------- view

  fit(
    bbox: Bbox | null,
    options: { maxZoom?: number; animate?: boolean; padding?: PaddingOptions } = {},
  ): void {
    if (!bbox) return;
    this.map.fitBounds(bbox, {
      padding: options.padding ?? 60,
      maxZoom: options.maxZoom ?? 17,
      duration: options.animate === false ? 0 : 250,
    });
  }

  /** Brings one feature (a plot) into view, as close as its size allows. */
  fitFeature(bbox: Bbox | null, padding?: PaddingOptions): void {
    this.fit(bbox, { maxZoom: FEATURE_MAX_ZOOM, padding });
  }

  flyTo(position: Position, zoom?: number): void {
    this.map.easeTo({
      center: position,
      zoom: zoom ?? Math.max(this.map.getZoom(), 14),
      duration: 250,
    });
  }

  /** The map as a PNG image (what is on screen now). */
  snapshot(): Promise<Blob | null> {
    return new Promise((resolve) => {
      this.map.once('render', () => this.map.getCanvas().toBlob(resolve, 'image/png'));
      this.map.triggerRepaint();
    });
  }

  // ------------------------------------------------------------------------------------------------- selection

  /** Marks features on the map. The marks follow the features across tiles and zoom levels. */
  highlight(hits: Hit[]): void {
    const before = new Set(this.selected.map((hit) => hit.layerId));
    this.selected = hits;
    for (const id of new Set([...before, ...hits.map((hit) => hit.layerId)])) {
      this.applyHighlight(id);
    }
  }

  // ------------------------------------------------------------------------------------------------- upload preview

  /** Shows a file that has not been uploaded yet, straight from the browser. `null` removes it. */
  setPreview(data: GeoJSON.FeatureCollection | null, fit = true): void {
    (this.map.getSource(PREVIEW) as GeoJSONSource | undefined)?.setData(
      data ?? { type: 'FeatureCollection', features: [] },
    );
    if (data && fit) {
      const box = bounds(data);
      if (box) this.fit(box, { animate: false });
    }
  }

  // ------------------------------------------------------------------------------------------------- measuring

  /** Starts measuring: every click adds a point; the result is reported after each one. `null` stops and clears. */
  measure(mode: 'distance' | 'area' | null): void {
    this.measuring = mode ? { mode, points: [], length: 0, area: 0 } : null;
    this.map.getCanvas().style.cursor = mode ? 'crosshair' : '';
    this.map.doubleClickZoom[mode ? 'disable' : 'enable']();
    this.drawMeasure();
  }

  undoMeasurePoint(): void {
    if (!this.measuring) return;
    this.measuring = this.measured(this.measuring.mode, this.measuring.points.slice(0, -1));
    this.drawMeasure();
  }

  // ------------------------------------------------------------------------------------------------- plot changes

  /**
   * Draws a shape by clicks (or taps). A click on the last point again (a double click) ends it; a polygon also ends with
   * a click on its first corner. A finished line starts the next one. Each finished shape goes to onDrawn. `null` stops.
   */
  draw(kind: 'Polygon' | 'LineString' | null): void {
    this.drawing = kind ? { kind, points: [] } : null;
    this.pointer = null;
    this.snapped = null;
    this.map.getCanvas().style.cursor = kind ? 'crosshair' : '';
    if (kind) this.map.doubleClickZoom.disable();
    // The click that ends a polygon is often the second of a double click: zoom comes back after that dblclick.
    else setTimeout(() => this.drawing || this.map.doubleClickZoom.enable(), 400);
    this.drawSketch();
  }

  undoDrawPoint(): void {
    this.drawing?.points.pop();
    this.drawSketch();
    if (this.drawing) this.options.onDrawing?.(this.drawing.points, this.pointer);
  }

  /** Adds a corner where it was typed (a position, or a side's length from the last corner). */
  addDrawPoint(position: Position): void {
    if (!this.drawing) return;
    this.drawing.points.push(position);
    this.drawSketch();
    this.options.onDrawing?.(this.drawing.points, this.pointer);
  }

  /** Ends the shape being drawn (Enter), if it has enough corners: true when it ended. */
  finishDraw(): boolean {
    if (!this.drawing || this.drawing.points.length < (this.drawing.kind === 'Polygon' ? 3 : 2))
      return false;
    this.finishDrawing();
    return true;
  }

  /** The corners and sides of these plots pull a drawn or dragged corner onto them; `null` (or Alt held) snaps to nothing. */
  setSnap(shapes: (GeoJSON.Polygon | GeoJSON.MultiPolygon)[] | null): void {
    this.snapIndex = shapes && shapes.length > 0 ? new SnapIndex(shapes) : null;
    this.snapped = null;
  }

  /** The view: its box (west, south, east, north) and zoom. */
  view(): { bbox: Bbox; zoom: number } {
    const box = this.map.getBounds();
    return {
      bbox: [box.getWest(), box.getSouth(), box.getEast(), box.getNorth()],
      zoom: this.map.getZoom(),
    };
  }

  /** Lets the person drag the corners of this shape, drag a mid-point to add one, right-click a corner to remove it. `null` stops. */
  edit(geometry: Area | null): void {
    if (this.dragging) {
      this.dragging = null;
      this.map.dragPan.enable();
    }
    const polygons = !geometry
      ? null
      : geometry.type === 'Polygon'
        ? [geometry.coordinates]
        : geometry.coordinates;
    this.editing = polygons
      ? {
          multi: geometry!.type === 'MultiPolygon',
          polygons: polygons.map((rings) => rings.map((ring) => ring.slice(0, -1) as Position[])),
        }
      : null;
    this.drawSketch();
  }

  /** Shapes shown over the map while plots are changed (see SketchShape). */
  showShapes(shapes: SketchShape[]): void {
    this.shapes = shapes;
    this.drawSketch();
  }

  private finishDrawing(): void {
    const drawing = this.drawing!;
    const points = drawing.points;
    this.snapped = null;
    if (drawing.kind === 'Polygon') {
      this.draw(null);
      this.options.onDrawn?.({ type: 'Polygon', coordinates: [[...points, points[0]!]] });
    } else {
      drawing.points = [];
      this.drawSketch();
      this.options.onDrawn?.({ type: 'LineString', coordinates: points });
    }
  }

  private pixels(a: Position, b: Position): number {
    const pa = this.map.project(a);
    const pb = this.map.project(b);
    return Math.hypot(pa.x - pb.x, pa.y - pb.y);
  }

  private cornerAt(
    event: MapMouseEvent | MapTouchEvent,
  ): { p: number; r: number; i: number; mid: boolean } | null {
    if (!this.editing || !this.map.getLayer(`${SKETCH}-corner`)) return null;
    const { x, y } = event.point;
    // A fingertip needs more room than a mouse pointer.
    const reach = event.type.startsWith('touch') ? 14 : 5;
    const corner = this.map.queryRenderedFeatures(
      [
        [x - reach, y - reach],
        [x + reach, y + reach],
      ],
      { layers: [`${SKETCH}-corner`] },
    )[0];
    const props = corner?.properties as
      { p?: number; r?: number; i?: number; mid?: boolean } | undefined;
    return props?.p === undefined
      ? null
      : { p: props.p, r: props.r!, i: props.i!, mid: !!props.mid };
  }

  /** A corner (or a mid-point, which becomes a corner) is picked up to be dragged. */
  private grab(event: MapMouseEvent | MapTouchEvent): void {
    const corner = this.cornerAt(event);
    if (!corner) return;
    event.preventDefault();
    let index = corner.i;
    if (corner.mid) {
      index += 1;
      this.editing!.polygons[corner.p]![corner.r]!.splice(index, 0, [
        event.lngLat.lng,
        event.lngLat.lat,
      ]);
    }
    this.dragging = { p: corner.p, r: corner.r, i: index, mid: corner.mid, moved: false };
    this.map.dragPan.disable();
  }

  private drag(event: MapMouseEvent | MapTouchEvent): void {
    const { p, r, i } = this.dragging!;
    this.dragging!.moved = true;
    this.editing!.polygons[p]![r]![i] = this.pointerAt(event);
    this.drawSketch();
  }

  /** Where the pointer is, pulled onto a plot's corner or side within reach (not while Alt is held). */
  private pointerAt(event: MapMouseEvent | MapTouchEvent): Position {
    const position: Position = [event.lngLat.lng, event.lngLat.lat];
    this.snapped = null;
    if (!this.snapIndex || (event.originalEvent as MouseEvent).altKey) return position;
    const reachPx = event.type.startsWith('touch') ? SNAP_PX.touch : SNAP_PX.mouse;
    const far = this.map.unproject([event.point.x + reachPx, event.point.y + reachPx]);
    const reachDeg = Math.max(Math.abs(far.lng - position[0]), Math.abs(far.lat - position[1]));
    this.snapped = this.snapIndex.snap(
      position,
      { project: (point) => this.map.project(point) },
      reachPx,
      reachDeg,
    );
    return this.snapped?.position ?? position;
  }

  /** The corner is let go: the shape changed only if it really moved (a mere press adds no corner, changes nothing). */
  private drop(): void {
    const dragging = this.dragging;
    if (!dragging) return;
    this.dragging = null;
    this.map.dragPan.enable();
    this.snapped = null;
    if (dragging.moved) {
      this.drawSketch();
      this.edited();
    } else if (dragging.mid) {
      this.editing?.polygons[dragging.p]![dragging.r]!.splice(dragging.i, 1);
      this.drawSketch();
    }
  }

  private editedGeometry(): Area {
    const polygons = this.editing!.polygons.map((rings) =>
      rings.map((ring) => [...ring, ring[0]!]),
    );
    return this.editing!.multi
      ? { type: 'MultiPolygon', coordinates: polygons }
      : { type: 'Polygon', coordinates: polygons[0]! };
  }

  private edited(): void {
    if (this.editing) this.options.onEdited?.(this.editedGeometry());
  }

  private drawSketch(): void {
    const feature = (
      geometry: GeoJSON.Geometry,
      properties: Record<string, unknown>,
    ): GeoJSON.Feature => ({ type: 'Feature', properties, geometry });
    const features = this.shapes.map((shape) =>
      feature(shape.geometry, { kind: shape.kind, label: shape.label ?? '' }),
    );
    if (this.editing) {
      features.push(feature(this.editedGeometry(), { kind: 'edit' }));
      this.editing.polygons.forEach((rings, p) =>
        rings.forEach((ring, r) =>
          ring.forEach((corner, i) => {
            const next = ring[(i + 1) % ring.length]!;
            features.push(feature({ type: 'Point', coordinates: corner }, { p, r, i }));
            features.push(
              feature(
                {
                  type: 'Point',
                  coordinates: [(corner[0] + next[0]) / 2, (corner[1] + next[1]) / 2],
                },
                { p, r, i, mid: true },
              ),
            );
          }),
        ),
      );
    }
    const points = this.drawing?.points ?? [];
    points.forEach((point) => features.push(feature({ type: 'Point', coordinates: point }, {})));
    // The side being drawn follows the pointer (and, for a plot, closes back to the first corner).
    const outline = this.pointer && points.length > 0 ? [...points, this.pointer] : points;
    if (outline.length >= 2) {
      const closed = this.drawing!.kind === 'Polygon' && outline.length >= 3;
      features.push(
        feature(
          { type: 'LineString', coordinates: closed ? [...outline, outline[0]!] : outline },
          { kind: 'edit' },
        ),
      );
    }
    if (this.snapped) {
      features.push(
        feature(
          { type: 'Point', coordinates: this.snapped.position },
          { kind: 'snap', edge: this.snapped.kind === 'edge' },
        ),
      );
    }
    (this.map.getSource(SKETCH) as GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features,
    });
  }

  // ------------------------------------------------------------------------------------------------- internals

  /** The sources that hold our own data (GIS layers and the upload preview), as opposed to the basemap. */
  private dataSources(): string[] {
    return [...[...this.layers.keys()].map((id) => layerIds(id).source), PREVIEW].filter((id) =>
      this.map.getSource(id),
    );
  }

  /** The address of a layer's tiles, with the attributes its style and filter read. */
  private tileUrl(layer: EngineLayer): string {
    const props = [
      ...new Set([...styleAttributes(layer.style), ...(layer.extraAttributes ?? [])]),
    ].sort();
    // The version is part of the address, so a replaced file never shows tiles the browser kept.
    return `${API_ORIGIN}/layers/tiles/{z}/{x}/{y}?v=${layer.version}&l=${encodeURIComponent(JSON.stringify([[layer.id, props]]))}`;
  }

  private removeMapLayers(id: number): void {
    const ids = layerIds(id);
    Object.values(ids).forEach(
      (layer) => layer !== ids.source && this.map.getLayer(layer) && this.map.removeLayer(layer),
    );
    this.drawn.delete(id);
  }

  private dropLayer(id: number): void {
    this.removeMapLayers(id);
    if (this.map.getSource(layerIds(id).source)) this.map.removeSource(layerIds(id).source);
    this.layers.delete(id);
    this.ownUrls.delete(id);
  }

  /**
   * The drawing order, bottom to top: basemap, the GIS layers by their order (surface, line, points), then every
   * highlight, every label, the upload preview and the measuring tool.
   */
  private restack(): void {
    const ordered = [...this.layers.values()].sort((a, b) => a.zOrder - b.zOrder || a.id - b.id);
    const top: string[] = [];
    for (const layer of ordered) {
      const ids = layerIds(layer.id);
      for (const id of [ids.fill, ids.extrusion, ids.line, ids.point]) {
        if (this.map.getLayer(id)) this.map.moveLayer(id);
      }
      top.push(ids.highlight);
    }
    ordered.forEach((layer) => top.push(layerIds(layer.id).label));
    for (const id of [
      ...top,
      `${PREVIEW}-fill`,
      `${PREVIEW}-line`,
      `${PREVIEW}-point`,
      `${MEASURE}-fill`,
      `${MEASURE}-line`,
      `${MEASURE}-point`,
      `${MEASURE}-label`,
      `${SKETCH}-fill`,
      `${SKETCH}-old`,
      `${SKETCH}-line`,
      `${SKETCH}-label`,
      `${SKETCH}-corner`,
      `${SKETCH}-snap`,
    ]) {
      if (this.map.getLayer(id)) this.map.moveLayer(id);
    }
  }

  /** Brings the layer's source from the `before` marks to the current ones. */
  private applySurveyed(layerId: number, before: Map<number, SurveyState>): void {
    const source = layerIds(layerId).source;
    const next = this.surveyed.get(layerId);
    if (!next || !this.map.getSource(source)) return;
    const target = (id: number) => ({ source, sourceLayer: `l${layerId}`, id });
    for (const id of before.keys()) {
      if (!next.has(id)) this.map.removeFeatureState(target(id), 'survey');
    }
    for (const [id, state] of next) {
      if (before.get(id) !== state) this.map.setFeatureState(target(id), { survey: state });
    }
  }

  private applyHighlight(layerId: number): void {
    const id = layerIds(layerId).highlight;
    if (!this.map.getLayer(id)) return;
    const featureIds = this.selected
      .filter((hit) => hit.layerId === layerId)
      .map((hit) => hit.featureId);
    this.map.setFilter(id, ['in', ['id'], ['literal', featureIds]]);
  }

  private hitsAt(event: MapMouseEvent): Hit[] {
    const queryable = [...this.layers.keys()]
      .flatMap((id) => [
        layerIds(id).fill,
        layerIds(id).extrusion,
        layerIds(id).line,
        layerIds(id).point,
      ])
      .filter((id) => this.map.getLayer(id));
    if (queryable.length === 0) return [];
    const { x, y } = event.point;
    // What is exactly under the pointer comes first; then a few pixels of tolerance, so thin lines and small points can
    // be clicked. Without that order a click near a plot's edge could pick its neighbour (a join took the wrong plot).
    return hitsOf([
      ...this.map.queryRenderedFeatures([x, y], { layers: queryable }),
      ...this.map.queryRenderedFeatures(
        [
          [x - 4, y - 4],
          [x + 4, y + 4],
        ],
        { layers: queryable },
      ),
    ]);
  }

  private previewAt(event: MapMouseEvent): Record<string, unknown> | null {
    const layers = [`${PREVIEW}-fill`, `${PREVIEW}-line`, `${PREVIEW}-point`].filter((id) =>
      this.map.getLayer(id),
    );
    if (layers.length === 0) return null;
    const { x, y } = event.point;
    const feature = this.map.queryRenderedFeatures(
      [
        [x - 4, y - 4],
        [x + 4, y + 4],
      ],
      { layers },
    )[0];
    return feature ? (feature.properties as Record<string, unknown>) : null;
  }

  private click(event: MapMouseEvent): void {
    const position: Position = [event.lngLat.lng, event.lngLat.lat];
    if (this.drawing) {
      const { kind, points } = this.drawing;
      const near = (point: Position | undefined) =>
        point !== undefined && this.pixels(position, point) < CLOSE_PX;
      if (
        points.length >= (kind === 'Polygon' ? 3 : 2) &&
        (near(points.at(-1)) || (kind === 'Polygon' && near(points[0])))
      ) {
        this.finishDrawing();
      } else if (!near(points.at(-1))) {
        // The corner goes where the pointer snapped (a tap has no hover before it, so it snaps here).
        points.push(this.pointerAt(event));
        this.pointer = null;
        this.drawSketch();
        this.options.onDrawing?.(points, null);
      }
      return;
    }
    if (this.editing) return;
    if (this.measuring) {
      this.measuring = this.measured(this.measuring.mode, [...this.measuring.points, position]);
      this.drawMeasure();
      return;
    }
    if (this.options.onPreviewClick) {
      this.options.onPreviewClick(this.previewAt(event), position);
    }
    this.options.onClick?.(this.hitsAt(event), position);
  }

  private measured(mode: 'distance' | 'area', points: Position[]): Measurement {
    return {
      mode,
      points,
      length: pathLength(mode === 'area' && points.length > 2 ? [...points, points[0]!] : points),
      area: mode === 'area' ? ringArea(points) : 0,
    };
  }

  private drawMeasure(): void {
    const measurement = this.measuring;
    const points = measurement?.points ?? [];
    const features: GeoJSON.Feature[] = points.map((point) => ({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Point', coordinates: point },
    }));
    if (points.length >= 2) {
      features.push({
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: measurement?.mode === 'area' ? [...points, points[0]!] : points,
        },
      });
    }
    if (measurement?.mode === 'area' && points.length >= 3) {
      features.push({
        type: 'Feature',
        properties: {},
        geometry: { type: 'Polygon', coordinates: [[...points, points[0]!]] },
      });
    }
    (this.map.getSource(MEASURE) as GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features,
    });
    this.options.onMeasure?.(measurement);
  }

  private addToolLayers(): void {
    const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
    this.map.addSource(PREVIEW, { type: 'geojson', data: empty, tolerance: 0.2 });
    this.map.addLayer({
      id: `${PREVIEW}-fill`,
      type: 'fill',
      source: PREVIEW,
      filter: ['==', ['geometry-type'], 'Polygon'],
      paint: { 'fill-color': PREVIEW_COLOR, 'fill-opacity': 0.28 },
    });
    this.map.addLayer({
      id: `${PREVIEW}-line`,
      type: 'line',
      source: PREVIEW,
      filter: ['!=', ['geometry-type'], 'Point'],
      paint: { 'line-color': PREVIEW_COLOR, 'line-width': 2 },
    });
    this.map.addLayer({
      id: `${PREVIEW}-point`,
      type: 'circle',
      source: PREVIEW,
      filter: ['==', ['geometry-type'], 'Point'],
      paint: {
        'circle-radius': 5,
        // A point may bring its own colour (the dashboard's survey status); a file preview has none.
        'circle-color': ['coalesce', ['get', 'color'], PREVIEW_COLOR],
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 1.5,
      },
    });
    this.map.addSource(MEASURE, { type: 'geojson', data: empty });
    this.map.addLayer({
      id: `${MEASURE}-fill`,
      type: 'fill',
      source: MEASURE,
      filter: ['==', ['geometry-type'], 'Polygon'],
      paint: { 'fill-color': HIGHLIGHT, 'fill-opacity': 0.2 },
    });
    this.map.addLayer({
      id: `${MEASURE}-line`,
      type: 'line',
      source: MEASURE,
      filter: ['==', ['geometry-type'], 'LineString'],
      paint: { 'line-color': '#111827', 'line-width': 2.5, 'line-dasharray': [2, 1.5] },
    });
    this.map.addLayer({
      id: `${MEASURE}-point`,
      type: 'circle',
      source: MEASURE,
      filter: ['==', ['geometry-type'], 'Point'],
      paint: {
        'circle-radius': 4.5,
        'circle-color': '#ffffff',
        'circle-stroke-color': '#111827',
        'circle-stroke-width': 2,
      },
    });
    this.map.addSource(SKETCH, { type: 'geojson', data: empty });
    this.map.addLayer({
      id: `${SKETCH}-fill`,
      type: 'fill',
      source: SKETCH,
      filter: ['all', ['==', ['geometry-type'], 'Polygon'], ['!=', ['get', 'kind'], 'old']],
      paint: {
        'fill-color': [
          'match',
          ['get', 'kind'],
          'keep',
          '#16a34a',
          'edit',
          HIGHLIGHT,
          'bad',
          '#dc2626',
          SKETCH_COLOR,
        ],
        'fill-opacity': 0.25,
      },
    });
    this.map.addLayer({
      id: `${SKETCH}-old`,
      type: 'line',
      source: SKETCH,
      filter: ['==', ['get', 'kind'], 'old'],
      paint: { 'line-color': '#4b5563', 'line-width': 2, 'line-dasharray': [2, 1.5] },
    });
    this.map.addLayer({
      id: `${SKETCH}-line`,
      type: 'line',
      source: SKETCH,
      filter: ['all', ['!=', ['geometry-type'], 'Point'], ['!=', ['get', 'kind'], 'old']],
      paint: {
        'line-color': [
          'match',
          ['get', 'kind'],
          'keep',
          '#15803d',
          'edit',
          '#c2410c',
          'bad',
          '#b91c1c',
          SKETCH_COLOR,
        ],
        'line-width': 2.5,
      },
    });
    this.map.addLayer({
      id: `${SKETCH}-label`,
      type: 'symbol',
      source: SKETCH,
      filter: ['all', ['==', ['geometry-type'], 'Polygon'], ['!=', ['get', 'label'], '']],
      layout: {
        'text-field': ['get', 'label'],
        'text-font': MAP_FONT,
        'text-size': 14,
        'text-allow-overlap': true,
      },
      paint: { 'text-color': '#111827', 'text-halo-color': '#ffffff', 'text-halo-width': 2 },
    });
    this.map.addLayer({
      id: `${SKETCH}-corner`,
      type: 'circle',
      source: SKETCH,
      filter: ['all', ['==', ['geometry-type'], 'Point'], ['!=', ['get', 'kind'], 'snap']],
      paint: {
        'circle-radius': ['case', ['boolean', ['get', 'mid'], false], 3.5, 5],
        'circle-color': ['case', ['boolean', ['get', 'mid'], false], '#fed7aa', '#ffffff'],
        'circle-stroke-color': '#c2410c',
        'circle-stroke-width': 2,
      },
    });
    // What the pointer snapped to: a ring on a plot's corner, a dot on its side.
    this.map.addLayer({
      id: `${SKETCH}-snap`,
      type: 'circle',
      source: SKETCH,
      filter: ['==', ['get', 'kind'], 'snap'],
      paint: {
        'circle-radius': ['case', ['boolean', ['get', 'edge'], false], 4, 8],
        'circle-color': ['case', ['boolean', ['get', 'edge'], false], SNAP_COLOR, 'rgba(0,0,0,0)'],
        'circle-stroke-color': SNAP_COLOR,
        'circle-stroke-width': 2.5,
      },
    });
  }
}

/** The bounding box of GeoJSON features, or null when there is none. */
export function bounds(data: GeoJSON.FeatureCollection): Bbox | null {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  const visit = (coordinates: unknown): void => {
    if (!Array.isArray(coordinates)) return;
    if (typeof coordinates[0] === 'number' && typeof coordinates[1] === 'number') {
      west = Math.min(west, coordinates[0]);
      east = Math.max(east, coordinates[0]);
      south = Math.min(south, coordinates[1]);
      north = Math.max(north, coordinates[1]);
    } else {
      coordinates.forEach(visit);
    }
  };
  const geometry = (g: GeoJSON.Geometry | null): void => {
    if (!g) return;
    if (g.type === 'GeometryCollection') g.geometries.forEach(geometry);
    else visit(g.coordinates);
  };
  data.features.forEach((feature) => geometry(feature.geometry));
  return Number.isFinite(west) && Number.isFinite(south) ? [west, south, east, north] : null;
}

export type { GeometryType, LayerStyle };
export { MAP_FONT };

/**
 * How a screen gets its map. Screens ask for it instead of creating the map themselves, so a test can hand them a
 * stand-in: the real map needs WebGL, which the unit-test browser does not have.
 */
export const MAP_ENGINE = new InjectionToken<
  (container: HTMLElement, options: EngineOptions) => MapEngine
>('MAP_ENGINE', {
  providedIn: 'root',
  factory: () => (container, options) => new MapEngine(container, options),
});
