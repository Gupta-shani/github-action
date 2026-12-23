import type * as GeoJSON from 'geojson';
import { computed, signal } from '@angular/core';
import { errorMessage } from '../../../../core/api-error';
import { t } from '../../../../core/i18n';
import {
  type Position,
  bearing,
  destination,
  distance,
  parseLatLon,
  pathLength,
  ringArea,
  sidesCross,
} from '../../../../shared/map/geo-math';
import type { MapEngine, SketchShape } from '../../../../shared/map/map-engine';
import type {
  FormField,
  NewPlotCheck,
  NewPlotPlace,
  SurveyService,
  Value,
} from '../../../../core/services/survey.service';

/** Plots are read for snapping only this close in (the API refuses a view much wider than zoom 16 shows). */
export const SNAP_MIN_ZOOM = 16;
const SNAP_DELAY_MS = 250;
const CHECK_DELAY_MS = 300;
const FOOT_M = 0.3048;
/** The longest side that may be typed, in metres. */
const MAX_SIDE_M = 10_000;

export type SnapState = 'on' | 'off' | 'zoom' | 'many' | 'none';

/** One rule of a new plot as the panel lists it: met or not, and the words for it. */
export interface Rule {
  ok: boolean;
  text: string;
}

/**
 * A new plot being drawn on the web map: snapping to the plots around, live measures, corners typed by position or by a
 * side's length, the form questions of its file, and the rules checked by the API as the shape changes. The panel
 * (PlotChange) shows it; the map engine draws.
 */
export class NewPlotDraft {
  /** The corners placed so far and where the (snapped) pointer is, while the outline is drawn. */
  readonly points = signal<Position[]>([]);
  readonly pointer = signal<Position | null>(null);
  /** Where the pointer last was on the map: a typed side goes that way from the last corner. */
  readonly aim = signal<Position | null>(null);
  readonly snapOn = signal(true);
  readonly snapState = signal<SnapState>('zoom');
  readonly sideText = signal('');
  readonly unit = signal<'m' | 'ft'>('m');
  readonly cornerText = signal('');
  readonly typeError = signal('');
  readonly fields = signal<FormField[]>([]);
  readonly values = signal<Record<string, Value>>({});
  readonly check = signal<NewPlotCheck | null>(null);
  readonly checking = signal(false);
  readonly checkError = signal('');

  /** What the outline measures now, with the side being drawn to the pointer. */
  readonly live = computed(() => {
    const points = this.points();
    const pointer = this.pointer();
    const outline = pointer && points.length > 0 ? [...points, pointer] : points;
    const last = points.at(-1);
    return {
      corners: points.length,
      side: pointer && last ? distance(last, pointer) : null,
      area: ringArea(outline),
      perimeter: outline.length > 2 ? pathLength([...outline, outline[0]!]) : pathLength(outline),
      crosses: outline.length > 3 && sidesCross(outline, true),
    };
  });
  /** The compass direction a typed side goes, from the last corner towards where the pointer last was. */
  readonly sideBearing = computed(() => {
    const last = this.points().at(-1);
    const aim = this.aim();
    return last && aim && distance(last, aim) > 0 ? Math.round(bearing(last, aim)) : null;
  });
  /** The rules the drawn plot meets or breaks, as the API decided them. */
  readonly rules = computed((): Rule[] => {
    const check = this.check();
    if (!check) return [];
    const rules: Rule[] = [
      { ok: check.valid, text: t('The sides do not cross each other') },
      { ok: !check.tooSmall, text: t('At least 1 sq m') },
      { ok: !check.thin, text: t('No part narrower than 0.5 m') },
      {
        ok: check.overlaps.length === 0,
        text:
          check.overlaps.length === 0
            ? t('Does not cover another plot')
            : t(
                'Covers {0}',
                check.overlaps
                  .map((plot) => (plot.plotNo ? t('Plot {0}', plot.plotNo) : t('a plot')))
                  .join(', '),
              ),
      },
    ];
    rules.push(
      this.outsideEveryFile
        ? { ok: !check.away, text: t('Touches a file of this scheme') }
        : { ok: !check.outside, text: t("Inside its file's area (touching the edge is fine)") },
    );
    if (check.plotNoUsed) rules.push({ ok: false, text: t('Plot number not used in this file') });
    return rules;
  });
  /** The API checked the plot as it is now, and it breaks no rule. */
  readonly passes = computed(() => {
    const check = this.check();
    return !this.checking() && !!check && check.problem === null && !check.plotNoUsed;
  });

  private outsideEveryFile = false;
  private snapTimer: ReturnType<typeof setTimeout> | undefined;
  private checkTimer: ReturnType<typeof setTimeout> | undefined;
  /** Counters: only the answer to the newest request is used. */
  private snaps = 0;
  private checks = 0;
  private fieldLoads = 0;
  private gone = false;

  constructor(
    private readonly api: SurveyService,
    private readonly engine: () => MapEngine,
    /** The layers on the map whose plots a corner snaps to. */
    private readonly layers: () => number[],
  ) {}

  /** The engine reports the outline being drawn. */
  drawing(points: Position[], pointer: Position | null): void {
    this.points.set([...points]);
    this.pointer.set(pointer);
    if (pointer) this.aim.set(pointer);
  }

  /** The map moved: the plots to snap to are read again for the new view (a moment after it stops). */
  viewChanged(): void {
    clearTimeout(this.snapTimer);
    this.snapTimer = setTimeout(() => void this.loadSnap(), SNAP_DELAY_MS);
  }

  toggleSnap(on: boolean): void {
    this.snapOn.set(on);
    void this.loadSnap();
  }

  async loadSnap(): Promise<void> {
    const call = ++this.snaps;
    const layers = this.layers();
    if (!this.snapOn() || layers.length === 0) {
      this.engine().setSnap(null);
      this.snapState.set(this.snapOn() ? 'none' : 'off');
      return;
    }
    const { bbox, zoom } = this.engine().view();
    if (zoom < SNAP_MIN_ZOOM) {
      this.engine().setSnap(null);
      this.snapState.set('zoom');
      return;
    }
    try {
      const { plots, more } = await this.api.snapPlots(layers, bbox);
      if (call !== this.snaps || this.gone) return;
      this.engine().setSnap(plots.map((plot) => plot.geometry));
      this.snapState.set(more ? 'many' : 'on');
    } catch {
      if (call !== this.snaps || this.gone) return;
      // Drawing goes on without snapping; the map says why only if the person zooms (a refusal means "zoom in").
      this.engine().setSnap(null);
      this.snapState.set('zoom');
    }
  }

  /** A corner typed as "latitude, longitude" (as the map's go-to box takes it). */
  typeCorner(): void {
    const corner = parseLatLon(this.cornerText());
    // The map (Web Mercator) ends at 85° north and south.
    if (!corner || Math.abs(corner[1]) > 85) {
      this.typeError.set(t('Type latitude, longitude, for example 26.8467, 80.9462'));
      return;
    }
    this.typeError.set('');
    this.cornerText.set('');
    this.engine().addDrawPoint(corner);
  }

  /** A side typed by its length: the next corner goes that far from the last one, towards where the pointer last was. */
  typeSide(): void {
    const last = this.points().at(-1);
    const length = Number(this.sideText().trim()) * (this.unit() === 'ft' ? FOOT_M : 1);
    const direction = this.sideBearing();
    if (!last) {
      this.typeError.set(t('Place the first corner on the map, then type the length of each side'));
      return;
    }
    if (direction === null) {
      this.typeError.set(t('Point on the map the way the side goes, then type its length'));
      return;
    }
    if (!Number.isFinite(length) || length <= 0 || length > MAX_SIDE_M) {
      this.typeError.set(t('Type the length of the side as a number, for example 12.5'));
      return;
    }
    this.typeError.set('');
    this.sideText.set('');
    this.engine().addDrawPoint(destination(last, direction, length));
  }

  /** The questions of the file the plot goes into; answers already given to the same questions are kept. */
  async loadFields(place: NewPlotPlace): Promise<void> {
    const call = ++this.fieldLoads;
    try {
      const { fields } = await this.api.newPlotFields(place);
      if (call !== this.fieldLoads || this.gone) return;
      this.fields.set(fields);
      const before = this.values();
      this.values.set(
        Object.fromEntries(fields.map((field) => [field.key, before[field.key] ?? null])),
      );
    } catch (error) {
      if (call === this.fieldLoads && !this.gone)
        this.checkError.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }

  /** Checks the plot against the rules a moment after the last change (shape, file or number). */
  scheduleCheck(place: NewPlotPlace, shape: GeoJSON.Geometry, plotNo: string): void {
    this.outsideEveryFile = place.layerId === undefined;
    const call = ++this.checks;
    this.checking.set(true);
    clearTimeout(this.checkTimer);
    this.checkTimer = setTimeout(async () => {
      try {
        const check = await this.api.checkNewPlot(place, shape, plotNo);
        if (call !== this.checks || this.gone) return;
        this.check.set(check);
        this.checkError.set('');
        this.engine().showShapes([
          ...check.overlaps.map((plot): SketchShape => ({ geometry: plot.geometry, kind: 'bad' })),
          ...(check.outside ? [{ geometry: check.outside.geometry, kind: 'bad' as const }] : []),
        ]);
      } catch (error) {
        if (call !== this.checks || this.gone) return;
        this.check.set(null);
        this.checkError.set(errorMessage(error, 'Your session has ended. Sign in again.'));
      } finally {
        if (call === this.checks && !this.gone) this.checking.set(false);
      }
    }, CHECK_DELAY_MS);
  }

  /** The panel closed: nothing more is drawn or asked. */
  dispose(): void {
    this.gone = true;
    clearTimeout(this.snapTimer);
    clearTimeout(this.checkTimer);
    this.engine().setSnap(null);
  }
}
