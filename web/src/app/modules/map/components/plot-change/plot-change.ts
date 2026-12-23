import type * as GeoJSON from 'geojson';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type OnInit,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { errorMessage } from '../../../../core/api-error';
import { newUuid } from '../../../../core/uuid';
import { t } from '../../../../core/i18n';
import { type Position, formatArea, formatLength, ringArea } from '../../../../shared/map/geo-math';
import type { Hit, MapEngine, SketchShape } from '../../../../shared/map/map-engine';
import {
  type CutPart,
  type MapChange,
  type MapPlot,
  type NewPlotPlace,
  SurveyService,
  type Value,
} from '../../../../core/services/survey.service';
import { NewPlotDraft } from './new-plot-draft';
import { PartFields, hasAnswerProblem } from './part-fields';

type Area = GeoJSON.Polygon | GeoJSON.MultiPolygon;
/** Most parts one divide may make, and most plots one join may take (as the API allows). */
const MAX_PARTS = 10;
const LETTERS = 'ABCDEFGHIJ';

/** What is typed for one part of a divide: its plot number and its answers. */
interface PartAnswers {
  plotNo: string;
  values: Record<string, Value>;
}

/** What is changed: a plot (divide, join from it) or a new plot. */
export interface ChangeStart {
  kind: 'SPLIT' | 'MERGE' | 'NEW_PLOT';
  layerId: number | null;
  featureId: number | null;
}

/** A file a new plot may go into; `layerId` null = outside every file (the scheme's "Surveyor-added plots"). */
export interface FileChoice {
  layerId: number | null;
  schemeCd: number | null;
  name: string;
}

/** A file choice by what it is, not by its place in the list (the list follows the scheme picked on the map). */
const fileKey = (file: FileChoice): string =>
  file.layerId !== null ? `layer:${file.layerId}` : `outside:${file.schemeCd}`;

/** The area of a polygon (outer rings less their holes), in m². */
const areaOf = (shape: Area): number =>
  (shape.type === 'Polygon' ? [shape.coordinates] : shape.coordinates).reduce(
    (sum, [outer, ...holes]) =>
      sum +
      ringArea(outer as Position[]) -
      holes.reduce((hole, ring) => hole + ringArea(ring as Position[]), 0),
    0,
  );

const TITLES: Record<ChangeStart['kind'], string> = {
  SPLIT: 'Split plot',
  MERGE: 'Merge plots',
  NEW_PLOT: 'Add a new plot',
};

/**
 * Changes plots on the web map: draw a new plot, divide a plot by lines, or join touching plots. The
 * change is saved at once (no review). The map draws; this panel says what to do and sends the change.
 */
@Component({
  selector: 'app-plot-change',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PartFields],
  // Bounded by the map's panel slot, so a long divide (many parts) scrolls inside the panel, not the page.
  host: { class: 'flex min-h-0 flex-col', '(document:keydown)': 'key($event)' },
  templateUrl: './plot-change.html',
})
export class PlotChange implements OnInit {
  protected readonly t = t;
  protected readonly letters = LETTERS;
  protected readonly formatArea = formatArea;
  protected readonly formatLength = formatLength;
  private readonly api = inject(SurveyService);

  readonly start = input.required<ChangeStart>();
  readonly engine = input.required<MapEngine>();
  /** NEW_PLOT: the files the plot may go into. */
  readonly files = input<FileChoice[]>([]);
  /** NEW_PLOT: the layers on the map whose plots a corner snaps to. */
  readonly snapLayers = input<number[]>([]);
  readonly saved = output<string>();
  readonly closed = output<void>();

  protected readonly plot = signal<MapPlot | null>(null);
  protected readonly shape = signal<Area | null>(null);
  protected readonly lines = signal<GeoJSON.LineString[]>([]);
  protected readonly parts = signal<CutPart[]>([]);
  protected readonly keep = signal(0);
  protected readonly answers = signal<PartAnswers[]>([]);
  /** A plot number typed for two parts (the API refuses it too). */
  protected readonly sameNumber = computed(() => {
    const numbers = this.answers()
      .map((part) => part.plotNo.trim().toLowerCase())
      .filter(Boolean);
    return new Set(numbers).size !== numbers.length;
  });
  protected readonly joined = signal<{ featureId: number; plot: MapPlot }[]>([]);
  protected readonly plotNo = signal('');
  /** The file chosen for a new plot (by fileKey); empty = the first one offered. */
  protected readonly fileChoice = signal('');
  protected readonly fileKey = fileKey;
  protected readonly file = computed(() => {
    const files = this.files();
    const chosen = this.fileChoice();
    return chosen ? files.find((file) => fileKey(file) === chosen) : files[0];
  });
  /** Where the new plot goes, as the API names it. */
  protected readonly place = computed((): NewPlotPlace | null => {
    const file = this.file();
    if (!file) return null;
    return file.layerId !== null ? { layerId: file.layerId } : { schemeCd: file.schemeCd! };
  });
  protected readonly remarks = signal('');
  /** Calls waiting for the API: while any is (an older cut answering does not end a newer one), Save waits. */
  private readonly pending = signal(0);
  protected readonly busy = computed(() => this.pending() > 0);
  protected readonly error = signal('');
  /** One id for this change, kept over retries: a save that timed out after the server kept it is not made twice. */
  private readonly clientUuid = newUuid();
  /** Set when the panel closes: an answer that arrives later must not draw on the map again. */
  private gone = false;
  /** Counts cut previews: only the answer for the newest lines is shown. */
  private cuts = 0;

  protected readonly title = computed(() => {
    const no = this.plot()?.plotNo;
    const kind = this.start().kind;
    return kind === 'NEW_PLOT' || !no
      ? t.any(TITLES[kind])
      : `${t.any(TITLES[kind])} · ${t('Plot {0}', no)}`;
  });
  protected readonly area = computed(() => {
    const shape = this.shape();
    return shape ? areaOf(shape) : null;
  });
  protected readonly joinedArea = computed(() =>
    this.joined().reduce((sum, plot) => sum + (plot.plot.areaSqM ?? 0), 0),
  );
  protected readonly ready = computed(() => {
    const plotNo = this.plotNo().trim();
    switch (this.start().kind) {
      case 'SPLIT':
        return (
          this.parts().length >= 2 &&
          this.answers().every(
            (part) =>
              part.plotNo.trim() !== '' &&
              !hasAnswerProblem(this.plot()?.fields ?? [], part.values),
          ) &&
          !this.sameNumber()
        );
      case 'MERGE':
        return this.joined().length >= 2 && plotNo !== '';
      case 'NEW_PLOT':
        return (
          this.shape() !== null &&
          plotNo !== '' &&
          this.file() !== undefined &&
          this.draft.passes() &&
          !hasAnswerProblem(this.draft.fields(), this.draft.values())
        );
    }
  });
  /** Why Save is not open yet, in plain words, shown beside it; empty once the change can be saved. */
  protected readonly stillNeeded = computed((): string => {
    if (this.ready()) return '';
    const plotNo = this.plotNo().trim();
    switch (this.start().kind) {
      case 'SPLIT':
        if (this.parts().length < 2) return t('Draw a line across the plot.');
        if (this.answers().some((part) => part.plotNo.trim() === ''))
          return t('Give every part a plot number.');
        if (this.sameNumber()) return t('Give each part its own plot number.');
        return t('Check the answers of every part: see the messages under the boxes.');
      case 'MERGE':
        if (this.joined().length < 2) return t('Pick at least two plots that touch.');
        return t('Enter the plot number.');
      case 'NEW_PLOT':
        if (this.shape() === null) return t('Draw the plot on the map.');
        if (!this.draft.passes()) return t('Fix the shape: see the checks above.');
        if (this.file() === undefined) return t('Choose the file.');
        if (plotNo === '') return t('Enter the plot number.');
        return t('Check the answers: see the messages under the boxes.');
    }
  });
  /** NEW_PLOT: snapping, live measures, typed corners, the file's questions and the rules. */
  protected readonly draft = new NewPlotDraft(
    this.api,
    () => this.engine(),
    () => this.snapLayers(),
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.gone = true;
      this.draft.dispose();
      const engine = this.engine();
      engine.draw(null);
      engine.edit(null);
      engine.showShapes([]);
    });
  }

  ngOnInit(): void {
    void this.begin();
  }

  /** A shape the person finished drawing on the map: the new plot, or a cut line. */
  drawn(geometry: GeoJSON.Polygon | GeoJSON.LineString): void {
    if (geometry.type === 'Polygon') {
      this.shape.set(geometry);
      this.engine().edit(geometry);
      this.draft.drawing([], null);
      this.fileChanged();
    } else {
      this.lines.update((lines) => [...lines, geometry]);
      void this.cut();
    }
  }

  /** The new plot's shape was corrected (a corner moved, added or removed). */
  edited(geometry: Area): void {
    this.shape.set(geometry);
    this.recheck();
  }

  /** The outline of a new plot being drawn changed (a corner placed, the pointer moved). */
  drawing(points: Position[], pointer: Position | null): void {
    if (this.start().kind === 'NEW_PLOT') this.draft.drawing(points, pointer);
  }

  /** The map moved: a new plot snaps to the plots of the new view. */
  viewChanged(): void {
    if (this.start().kind === 'NEW_PLOT') this.draft.viewChanged();
  }

  protected chooseFile(key: string): void {
    this.fileChoice.set(key);
    this.fileChanged();
  }

  protected typePlotNo(plotNo: string): void {
    this.plotNo.set(plotNo);
    this.recheck();
  }

  /**
   * Keys while a new plot is drawn: Enter ends the outline (or adds the typed side), Ctrl+Z takes the last corner back,
   * digits on the map type a side's length, Esc cancels. Keys typed in a box of the panel (or a list opened from it) are left alone.
   */
  protected key(event: KeyboardEvent): void {
    if (this.start().kind !== 'NEW_PLOT' || event.defaultPrevented) return;
    const target = event.target as HTMLElement | null;
    if (
      target?.closest(
        'input, textarea, select, dialog, button, a, [role="button"], [role="listbox"], [role="option"], [contenteditable="true"]',
      )
    )
      return;
    if (event.key === 'Escape') {
      this.closed.emit();
      return;
    }
    if (this.shape() !== null) return;
    const draft = this.draft;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      this.undo();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (draft.sideText().trim()) draft.typeSide();
      else this.engine().finishDraw();
    } else if (/^[0-9.]$/.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      draft.sideText.update((text) => text + event.key);
    } else if (event.key === 'Backspace' && draft.sideText()) {
      event.preventDefault();
      draft.sideText.update((text) => text.slice(0, -1));
    }
  }

  /** The new plot's file changed (or its shape was first drawn): its questions, then the rules again. */
  private fileChanged(): void {
    const place = this.place();
    if (!place || this.shape() === null) return;
    void this.draft.loadFields(place);
    this.recheck();
  }

  private recheck(): void {
    const place = this.place();
    const shape = this.shape();
    if (this.start().kind === 'NEW_PLOT' && place && shape)
      this.draft.scheduleCheck(place, shape, this.plotNo().trim());
  }

  /** Joining: a click on the map adds a plot of the same file, or takes it out again. */
  async toggleJoin(hits: Hit[]): Promise<void> {
    const start = this.start();
    const hit = hits.find((other) => other.layerId === start.layerId);
    if (!hit || hit.featureId === start.featureId || this.busy()) return;
    if (this.joined().some((plot) => plot.featureId === hit.featureId)) {
      this.joined.update((plots) => plots.filter((plot) => plot.featureId !== hit.featureId));
    } else if (this.joined().length >= MAX_PARTS) {
      this.error.set(t('At most {0} plots in one merge.', MAX_PARTS));
      return;
    } else {
      const plot = await this.load(() => this.api.mapPlot(hit.layerId, hit.featureId));
      if (!plot) return;
      this.joined.update((plots) => [...plots, { featureId: hit.featureId, plot }]);
    }
    this.error.set('');
    this.showJoin();
  }

  protected undo(): void {
    if (this.start().kind === 'NEW_PLOT' && this.shape() === null) {
      this.engine().undoDrawPoint();
      return;
    }
    this.lines.update((lines) => lines.slice(0, -1));
    if (this.lines().length) {
      void this.cut();
    } else {
      this.cuts++;
      this.parts.set([]);
      this.answers.set([]);
      this.showPlot();
    }
  }

  /** The part that stays this plot takes the number it had; the part that had it takes the other's. */
  protected chooseKeep(index: number): void {
    const from = this.keep();
    this.answers.update((parts) =>
      parts.map((part, at) =>
        at === from
          ? { ...part, plotNo: parts[index]!.plotNo }
          : at === index
            ? { ...part, plotNo: parts[from]!.plotNo }
            : part,
      ),
    );
    this.keep.set(index);
    this.showParts();
  }

  protected setPlotNo(index: number, plotNo: string): void {
    this.answers.update((parts) =>
      parts.map((part, at) => (at === index ? { ...part, plotNo } : part)),
    );
    this.showParts();
  }

  protected setValues(index: number, values: Record<string, Value>): void {
    this.answers.update((parts) =>
      parts.map((part, at) => (at === index ? { ...part, values } : part)),
    );
  }

  protected async save(): Promise<void> {
    const start = this.start();
    const plot = this.plot();
    const change: MapChange = {
      clientUuid: this.clientUuid,
      kind: start.kind,
      baseVersion: plot?.version ?? 0,
      ...(this.remarks().trim() ? { remarks: this.remarks().trim() } : {}),
    };
    if (start.kind === 'NEW_PLOT') {
      const file = this.file()!;
      Object.assign(
        change,
        file.layerId !== null ? { layerId: file.layerId } : { schemeCd: file.schemeCd },
      );
      Object.assign(change, {
        geometry: this.shape()!,
        plotNo: this.plotNo().trim(),
        values: this.draft.values(),
      });
    } else {
      Object.assign(change, { layerId: start.layerId!, featureId: start.featureId! });
      if (start.kind === 'SPLIT') {
        change.parts = this.parts().map((part, index) => ({
          geometry: part.geometry,
          plotNo: this.answers()[index]!.plotNo.trim(),
          values: this.answers()[index]!.values,
        }));
        change.keepPart = this.keep();
      }
      if (start.kind === 'MERGE') {
        const others = this.joined().slice(1);
        change.joinWith = others.map((other) => other.featureId);
        change.joinVersions = others.map((other) => other.plot.version);
        change.plotNo = this.plotNo().trim();
      }
    }
    const done = await this.load(() => this.api.changeOnMap(change));
    if (done) this.saved.emit(t('Saved. The map shows the change (#{0}).', done.id));
  }

  private async begin(): Promise<void> {
    const { kind, layerId, featureId } = this.start();
    if (kind === 'NEW_PLOT') {
      this.engine().draw('Polygon');
      void this.draft.loadSnap();
      return;
    }
    const plot = await this.load(() => this.api.mapPlot(layerId!, featureId!));
    if (!plot) return;
    this.plot.set(plot);
    if (kind === 'SPLIT') {
      this.showPlot();
      this.engine().draw('LineString');
    } else {
      this.joined.set([{ featureId: featureId!, plot }]);
      this.showJoin();
    }
  }

  /** The parts the cut lines make, from the API (it cuts exactly as the saved divide will). */
  private async cut(): Promise<void> {
    const { layerId, featureId } = this.start();
    const lines = this.lines();
    const cut = ++this.cuts;
    const result = await this.load(
      () => this.api.cutPlot(layerId!, featureId!, lines),
      () => cut === this.cuts,
    );
    if (cut !== this.cuts) return;
    if (!result) {
      // The last line did not cut (or made too many parts): it is dropped, the parts stay as they were.
      const failed = lines.at(-1);
      this.lines.update((now) => now.filter((line) => line !== failed));
      return;
    }
    // Every part starts from the divided plot: the first keeps its number, the others are numbered on (45.1, 45.2…).
    const plot = this.plot()!;
    const no = plot.plotNo ?? '';
    this.parts.set(result.parts);
    this.answers.set(
      result.parts.map((_, index) => ({
        plotNo: index === 0 || !no ? no : `${no}.${index}`,
        values: { ...plot.values },
      })),
    );
    this.keep.set(0);
    this.showParts();
  }

  /** `current` says whether the answer still counts: the error of one that does not is not shown. */
  private async load<T>(call: () => Promise<T>, current = () => true): Promise<T | null> {
    this.pending.update((count) => count + 1);
    this.error.set('');
    try {
      const result = await call();
      return this.gone ? null : result;
    } catch (error) {
      if (!this.gone && current())
        this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
      return null;
    } finally {
      this.pending.update((count) => count - 1);
    }
  }

  private showPlot(): void {
    const plot = this.plot();
    this.engine().showShapes(plot ? [{ geometry: plot.geometry, kind: 'old' }] : []);
  }

  private showParts(): void {
    this.engine().showShapes(
      this.parts().map((part, index): SketchShape => {
        const no = this.answers()[index]?.plotNo.trim();
        return {
          geometry: part.geometry,
          kind: index === this.keep() ? 'keep' : 'part',
          label: no ? `${LETTERS[index]} · ${no}` : LETTERS[index]!,
        };
      }),
    );
  }

  private showJoin(): void {
    this.engine().showShapes(
      this.joined().map(({ plot, featureId }) => ({
        geometry: plot.geometry,
        kind: 'join',
        label: plot.plotNo ?? String(featureId),
      })),
    );
  }
}
