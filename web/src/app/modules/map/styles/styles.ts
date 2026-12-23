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
import { type AttributeStats, GisService, type GisLayer } from '../../../core/services/gis.service';
import { type EngineLayer, MAP_ENGINE, type MapEngine } from '../../../shared/map/map-engine';
import { legend } from '../../../shared/map/style-compiler';
import {
  type Category,
  type ClassRange,
  type LabelPlacement,
  type LabelStyle,
  type LayerStyle,
  PALETTES,
  POINT_SHAPES,
  RAMPS,
  RULE_OPS,
  type Renderer,
  type RuleCondition,
  type StyleRule,
  type SymbolStyle,
  formatNumber,
  rampColors,
} from '../../../shared/map/style.model';
import { SymbolSwatch } from '../components/symbol-swatch/symbol-swatch';
import { t } from '../../../core/i18n';
import { DialogClose } from '../../../shared/components/dialog-close';
import { ListState } from '../../../shared/components/list-state';

type Tab = 'symbol' | 'classify' | 'labels' | 'visibility';
const MAX_CATEGORIES = 250;

/**
 * The styling screen. Everything offered here comes from the layer itself: its geometry decides which symbol
 * properties exist, its attributes decide what can be classified and labelled. Every change is drawn on the map at
 * once; nothing is stored until "Save".
 */
@Component({
  selector: 'app-styles',
  imports: [ListState, RouterLink, SymbolSwatch, DialogClose],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './styles.html',
  host: { class: 'flex min-h-0 flex-1 flex-col' },
})
export class Styles implements AfterViewInit {
  protected readonly t = t;
  private readonly api = inject(GisService);
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly container = viewChild.required<ElementRef<HTMLDivElement>>('map');
  private readonly resetDialog = viewChild.required<ElementRef<HTMLDialogElement>>('resetDialog');
  private readonly createEngine = inject(MAP_ENGINE);
  private engine: MapEngine | undefined;
  private statsRequest = 0;

  protected readonly shapes = POINT_SHAPES;
  protected readonly ramps = RAMPS;
  protected readonly palettes = PALETTES;
  protected readonly ops = RULE_OPS;
  protected readonly formatNumber = formatNumber;

  protected readonly layers = signal<GisLayer[]>([]);
  protected readonly layerId = signal<number | null>(null);
  protected readonly style = signal<LayerStyle | null>(null);
  protected readonly tab = signal<Tab>('symbol');
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly classifying = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly paletteIndex = signal(0);
  protected readonly rampIndex = signal(0);
  protected readonly classCount = signal(5);

  protected readonly layer = computed(
    () => this.layers().find((layer) => layer.id === this.layerId()) ?? null,
  );
  protected readonly geometry = computed(() => this.layer()?.geometryType ?? 'POLYGON');
  protected readonly attributes = computed(() => this.layer()?.attributes ?? []);
  protected readonly numericAttributes = computed(() =>
    this.attributes().filter((attribute) => attribute.type === 'number'),
  );
  protected readonly dirty = computed(
    () => JSON.stringify(this.style()) !== JSON.stringify(this.layer()?.style ?? null),
  );
  protected readonly key = computed(() =>
    this.style() ? legend(this.style()!) : { title: null, entries: [] },
  );
  /** Which symbol property a category, class or rule colours: the line itself for lines, the fill for everything else. */
  protected readonly colorKey = computed<'fillColor' | 'strokeColor'>(() =>
    this.geometry() === 'LINE' ? 'strokeColor' : 'fillColor',
  );
  protected readonly sizeKey = computed<'pointSize' | 'strokeWidth' | null>(() =>
    this.geometry() === 'POINT' ? 'pointSize' : this.geometry() === 'LINE' ? 'strokeWidth' : null,
  );
  protected readonly placements = computed<{ value: LabelPlacement; label: string }[]>(() =>
    this.geometry() === 'LINE'
      ? [
          { value: 'along', label: 'Along the line' },
          { value: 'center', label: 'At the middle, level' },
        ]
      : this.geometry() === 'POINT'
        ? [
            { value: 'above', label: 'Above the point' },
            { value: 'below', label: 'Below the point' },
            { value: 'left', label: 'Left of the point' },
            { value: 'right', label: 'Right of the point' },
            { value: 'center', label: 'On the point' },
          ]
        : [
            { value: 'center', label: 'Inside the area' },
            { value: 'along', label: 'Along the boundary' },
          ],
  );

  ngAfterViewInit(): void {
    const engine = this.createEngine(this.container().nativeElement, {
      onUnauthorized: () => void this.auth.refresh().then((ok) => ok && engine.reloadTiles()),
    });
    this.engine = engine;
    this.destroyRef.onDestroy(() => {
      engine.destroy();
    });
    void this.load(engine);
  }

  // ------------------------------------------------------------------------------------------------- layer and saving

  protected choose(id: number): void {
    // The picker is disabled while there are unsaved changes, so nothing is lost by switching.
    if (!this.dirty()) this.open(id);
  }

  protected async save(): Promise<void> {
    const layer = this.layer();
    const style = this.style();
    if (!layer || !style) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const saved = await this.api.saveStyle(layer.id, style);
      this.layers.update((layers) =>
        layers.map((other) => (other.id === layer.id ? { ...other, ...saved } : other)),
      );
      this.style.set(saved.style);
      this.draw();
      this.say('The style was saved. Everyone sees it on the map now.');
    } catch (error) {
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    } finally {
      this.busy.set(false);
    }
  }

  /** Drops the unsaved changes. */
  protected revert(): void {
    this.style.set(this.layer()?.style ?? null);
    this.draw();
  }

  protected askReset(): void {
    this.resetDialog().nativeElement.showModal();
  }

  /** Back to the style a new layer starts with. This is saved at once, as the server makes that style. */
  protected async reset(): Promise<void> {
    const layer = this.layer();
    if (!layer) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const saved = await this.api.resetStyle(layer.id);
      this.layers.update((layers) =>
        layers.map((other) => (other.id === layer.id ? { ...other, ...saved } : other)),
      );
      this.style.set(saved.style);
      this.draw();
      this.say('The layer has its default style again.');
    } catch (error) {
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    } finally {
      this.busy.set(false);
      this.resetDialog().nativeElement.close();
    }
  }

  protected zoomToLayer(): void {
    this.engine?.fit(this.layer()?.bbox ?? null);
  }

  // ------------------------------------------------------------------------------------------------- simple properties

  protected setStyle(
    change: Partial<Pick<LayerStyle, 'visible' | 'opacity' | 'minZoom' | 'maxZoom'>>,
  ): void {
    this.update((style) => ({ ...style, ...change }));
  }

  protected setSymbol(change: Partial<SymbolStyle>): void {
    this.update((style) => ({ ...style, symbol: { ...style.symbol, ...change } }));
  }

  protected setLabel(change: Partial<LabelStyle>): void {
    this.update((style) => {
      const label = { ...style.label, ...change };
      // Switching labels on needs something to write: start with the first attribute.
      if (label.enabled && !label.attribute) label.attribute = this.attributes()[0]?.name ?? null;
      return { ...style, label: label.attribute ? label : { ...label, enabled: false } };
    });
  }

  protected setExtrusion(change: Partial<LayerStyle['extrusion']>): void {
    this.update((style) => ({ ...style, extrusion: { ...style.extrusion, ...change } }));
  }

  // ------------------------------------------------------------------------------------------------- classification

  protected async setRenderer(type: Renderer['type']): Promise<void> {
    if (type === this.style()?.renderer.type) return;
    if (type === 'single') {
      this.update((style) => ({ ...style, renderer: { type: 'single' } }));
    } else if (type === 'categorized') {
      // Start with the attribute that makes the most useful categories: few distinct values.
      const best =
        [...this.attributes()]
          .filter((attribute) => attribute.distinct > 1)
          .sort((a, b) => a.distinct - b.distinct)[0] ?? this.attributes()[0];
      if (best) await this.categorize(best.name);
    } else if (type === 'graduated') {
      const first = this.numericAttributes()[0];
      if (first) await this.graduate(first.name, 'quantile', this.classCount());
    } else {
      const first = this.attributes()[0];
      this.update((style) => ({
        ...style,
        renderer: {
          type: 'rules',
          rules: first
            ? [
                {
                  label: 'Rule 1',
                  match: 'all',
                  conditions: [
                    { attribute: first.name, op: 'eq', value: String(first.top[0]?.value ?? '') },
                  ],
                  symbol: { [this.colorKey()]: PALETTES[0]!.colors[1]! },
                },
              ]
            : [],
        },
      }));
    }
  }

  /** One category per value of the attribute, read from the whole layer, coloured from the chosen palette. */
  protected async categorize(attribute: string): Promise<void> {
    const stats = await this.stats(attribute);
    if (typeof stats === 'string') return;
    const colors = PALETTES[this.paletteIndex()]!.colors;
    const categories: Category[] = stats.values.slice(0, MAX_CATEGORIES).map((entry, index) => ({
      value: entry.value,
      label: String(entry.value),
      symbol: { [this.colorKey()]: colors[index % colors.length]! },
    }));
    this.update((style) => ({
      ...style,
      renderer: { type: 'categorized', attribute, categories },
    }));
    if (stats.distinct > categories.length) {
      this.say(
        t(
          '"{0}" has {1} different values. The {2} most common are listed; the rest are drawn as "Other".',
          attribute,
          formatNumber(stats.distinct),
          categories.length,
        ),
      );
    }
  }

  protected recolorCategories(paletteIndex: number): void {
    this.paletteIndex.set(paletteIndex);
    const colors = PALETTES[paletteIndex]!.colors;
    this.updateRenderer('categorized', (renderer) => ({
      ...renderer,
      categories: renderer.categories.map((category, index) => ({
        ...category,
        symbol: { ...category.symbol, [this.colorKey()]: colors[index % colors.length]! },
      })),
    }));
  }

  protected setCategory(index: number, change: Partial<Category>): void {
    this.updateRenderer('categorized', (renderer) => ({
      ...renderer,
      categories: renderer.categories.map((category, at) =>
        at === index ? { ...category, ...change } : category,
      ),
    }));
  }

  protected removeCategory(index: number): void {
    this.updateRenderer('categorized', (renderer) => ({
      ...renderer,
      categories: renderer.categories.filter((_, at) => at !== index),
    }));
  }

  /** Classes over a number: equal steps or equal counts (computed by the server over every feature), or set by hand. */
  protected async graduate(
    attribute: string,
    method: 'equal' | 'quantile' | 'manual',
    count: number,
  ): Promise<void> {
    this.classCount.set(count);
    const current = this.style()?.renderer;
    if (
      method === 'manual' &&
      current?.type === 'graduated' &&
      current.attribute === attribute &&
      current.classes.length === count
    ) {
      this.updateRenderer('graduated', (renderer) => ({ ...renderer, method }));
      return;
    }
    const stats = await this.stats(attribute, count);
    // A newer request took over, or the error is already shown.
    if (typeof stats === 'string') return;
    const breaks = method === 'quantile' ? stats.quantile : stats.equal;
    if (!breaks || breaks.length < 2) {
      this.say(t('"{0}" has no numbers to make classes from.', attribute));
      return;
    }
    const colors = rampColors(RAMPS[this.rampIndex()]!.colors, breaks.length - 1);
    const size = this.sizeKey();
    const base = size ? this.style()!.symbol[size] : 0;
    const classes: ClassRange[] = breaks.slice(1).map((max, index) => ({
      min: breaks[index]!,
      max,
      label: `${formatNumber(breaks[index]!)} to ${formatNumber(max)}`,
      symbol: {
        [this.colorKey()]: colors[index]!,
        // Points and lines also grow with the value, which reads well even without colour.
        ...(size
          ? {
              [size]:
                Math.round(base * (0.6 + (1.2 * index) / Math.max(1, breaks.length - 2)) * 10) / 10,
            }
          : {}),
      },
    }));
    this.update((style) => ({
      ...style,
      renderer: { type: 'graduated', attribute, method, classes },
    }));
  }

  protected recolorClasses(rampIndex: number): void {
    this.rampIndex.set(rampIndex);
    this.updateRenderer('graduated', (renderer) => {
      const colors = rampColors(RAMPS[rampIndex]!.colors, renderer.classes.length);
      return {
        ...renderer,
        classes: renderer.classes.map((range, index) => ({
          ...range,
          symbol: { ...range.symbol, [this.colorKey()]: colors[index]! },
        })),
      };
    });
  }

  protected setClass(index: number, change: Partial<ClassRange>): void {
    this.updateRenderer('graduated', (renderer) => ({
      ...renderer,
      method: change.min !== undefined || change.max !== undefined ? 'manual' : renderer.method,
      classes: renderer.classes.map((range, at) =>
        at === index ? { ...range, ...change } : range,
      ),
    }));
  }

  protected setEntrySymbol(
    kind: 'categorized' | 'graduated' | 'rules',
    index: number,
    change: Partial<SymbolStyle>,
  ): void {
    const patch = <T extends { symbol: Partial<SymbolStyle> }>(entries: T[]) =>
      entries.map((entry, at) =>
        at === index ? { ...entry, symbol: { ...entry.symbol, ...change } } : entry,
      );
    if (kind === 'categorized')
      this.updateRenderer('categorized', (renderer) => ({
        ...renderer,
        categories: patch(renderer.categories),
      }));
    if (kind === 'graduated')
      this.updateRenderer('graduated', (renderer) => ({
        ...renderer,
        classes: patch(renderer.classes),
      }));
    if (kind === 'rules')
      this.updateRenderer('rules', (renderer) => ({ ...renderer, rules: patch(renderer.rules) }));
  }

  /** The colour of one category, class or rule: the fill, or for a line layer the line itself. */
  protected setEntryColor(
    kind: 'categorized' | 'graduated' | 'rules',
    index: number,
    color: string,
  ): void {
    this.setEntrySymbol(kind, index, { [this.colorKey()]: color });
  }

  protected addRule(): void {
    const first = this.attributes()[0];
    if (!first) return;
    this.updateRenderer('rules', (renderer) => {
      const colors = PALETTES[0]!.colors;
      const rule: StyleRule = {
        label: `Rule ${renderer.rules.length + 1}`,
        match: 'all',
        conditions: [{ attribute: first.name, op: 'eq', value: String(first.top[0]?.value ?? '') }],
        symbol: { [this.colorKey()]: colors[(renderer.rules.length + 1) % colors.length]! },
      };
      return { ...renderer, rules: [...renderer.rules, rule] };
    });
  }

  protected setRule(index: number, change: Partial<StyleRule>): void {
    this.updateRenderer('rules', (renderer) => ({
      ...renderer,
      rules: renderer.rules.map((rule, at) => (at === index ? { ...rule, ...change } : rule)),
    }));
  }

  protected removeRule(index: number): void {
    this.updateRenderer('rules', (renderer) => ({
      ...renderer,
      rules: renderer.rules.filter((_, at) => at !== index),
    }));
  }

  protected moveRule(index: number, direction: 1 | -1): void {
    this.updateRenderer('rules', (renderer) => {
      const rules = [...renderer.rules];
      const to = index + direction;
      if (to < 0 || to >= rules.length) return renderer;
      [rules[index], rules[to]] = [rules[to]!, rules[index]!];
      return { ...renderer, rules };
    });
  }

  protected setCondition(
    ruleIndex: number,
    conditionIndex: number,
    change: Partial<RuleCondition>,
  ): void {
    this.updateRenderer('rules', (renderer) => ({
      ...renderer,
      rules: renderer.rules.map((rule, at) => {
        if (at !== ruleIndex) return rule;
        return {
          ...rule,
          conditions: rule.conditions.map((condition, c) => {
            if (c !== conditionIndex) return condition;
            const next = { ...condition, ...change };
            const numeric = this.isNumeric(next.attribute);
            const op = RULE_OPS.find((entry) => entry.op === next.op);
            // A comparison that needs a number falls back to "is" on a text attribute; a number attribute compares numbers.
            if (op?.numeric && !numeric) next.op = 'eq';
            if (RULE_OPS.find((entry) => entry.op === next.op)?.noValue) {
              delete next.value;
            } else if (RULE_OPS.find((entry) => entry.op === next.op)?.numeric) {
              next.value = Number.isFinite(Number(next.value)) ? Number(next.value) : 0;
            } else {
              next.value = String(next.value ?? '');
            }
            return next;
          }),
        };
      }),
    }));
  }

  protected addCondition(ruleIndex: number): void {
    const first = this.attributes()[0];
    if (!first) return;
    this.updateRenderer('rules', (renderer) => ({
      ...renderer,
      rules: renderer.rules.map((rule, at) =>
        at === ruleIndex
          ? {
              ...rule,
              conditions: [...rule.conditions, { attribute: first.name, op: 'eq', value: '' }],
            }
          : rule,
      ),
    }));
  }

  protected removeCondition(ruleIndex: number, conditionIndex: number): void {
    this.updateRenderer('rules', (renderer) => ({
      ...renderer,
      rules: renderer.rules.map((rule, at) =>
        at === ruleIndex && rule.conditions.length > 1
          ? { ...rule, conditions: rule.conditions.filter((_, c) => c !== conditionIndex) }
          : rule,
      ),
    }));
  }

  protected isNumeric(attribute: string): boolean {
    return this.attributes().find((candidate) => candidate.name === attribute)?.type === 'number';
  }

  protected opsFor(attribute: string) {
    const numeric = this.isNumeric(attribute);
    return RULE_OPS.filter((entry) => !entry.numeric || numeric);
  }

  protected needsValue(op: string): boolean {
    return !RULE_OPS.find((entry) => entry.op === op)?.noValue;
  }

  protected entrySymbol(symbol: Partial<SymbolStyle>): SymbolStyle {
    return { ...this.style()!.symbol, ...symbol };
  }

  // ------------------------------------------------------------------------------------------------- internals

  private async load(engine: MapEngine): Promise<void> {
    try {
      const [layers, basemaps] = await Promise.all([
        this.api.layers(),
        this.api.basemaps(),
        engine.ready,
      ]);
      this.layers.set(layers.filter((layer) => layer.canStyle));
      engine.setBasemaps(
        basemaps,
        basemaps.find(
          (basemap) => basemap.category === 'STREET' && /light|grey|gray/i.test(basemap.name),
        )?.code ?? null,
      );
      const asked = Number(this.route.snapshot.queryParamMap.get('layer'));
      // Nothing is opened until a layer is chosen, unless a link named one.
      if (asked) this.open(asked);
    } catch (error) {
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    } finally {
      this.loading.set(false);
    }
  }

  private open(id: number): void {
    const layer = this.layers().find((candidate) => candidate.id === id);
    if (!layer) return;
    this.layerId.set(id);
    this.style.set(layer.style);
    this.error.set('');
    this.engine?.setLayers([]);
    this.draw();
    this.engine?.fit(layer.bbox, { animate: false });
  }

  private update(change: (style: LayerStyle) => LayerStyle): void {
    const style = this.style();
    if (!style) return;
    this.style.set(change(style));
    this.draw();
  }

  private updateRenderer<T extends Renderer['type']>(
    type: T,
    change: (renderer: Extract<Renderer, { type: T }>) => Renderer,
  ): void {
    this.update((style) =>
      style.renderer.type === type
        ? { ...style, renderer: change(style.renderer as Extract<Renderer, { type: T }>) }
        : style,
    );
  }

  /** The map shows the style being edited, immediately. */
  /** The layer last handed to the map, and from what: drawn again only when the layer or its style changed. */
  private drawn: { layer: GisLayer; style: LayerStyle; engine: EngineLayer } | undefined;
  private draw(): void {
    const layer = this.layer();
    const style = this.style();
    if (!layer || !style) return;
    if (this.drawn?.layer !== layer || this.drawn.style !== style) {
      // On this screen the layer is always shown, whatever its "visible by default" says, or there would be nothing to style.
      this.drawn = {
        layer,
        style,
        engine: {
          id: layer.id,
          geometryType: layer.geometryType,
          style: { ...style, visible: true },
          attributes: layer.attributes,
          version: layer.version,
          bbox: layer.bbox,
          zOrder: 1,
          visible: true,
          opacity: 1,
        },
      };
    }
    this.engine?.setLayers([this.drawn.engine]);
  }

  /** The numbers of an attribute; 'stale' when a newer request took over, 'failed' when the error is shown. */
  private async stats(
    attribute: string,
    classes = 5,
  ): Promise<AttributeStats | 'stale' | 'failed'> {
    const layer = this.layer();
    if (!layer) return 'stale';
    const mine = ++this.statsRequest;
    this.classifying.set(true);
    this.error.set('');
    try {
      const stats = await this.api.stats(layer.id, attribute, classes);
      return mine === this.statsRequest ? stats : 'stale';
    } catch (error) {
      if (mine !== this.statsRequest) return 'stale';
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
      return 'failed';
    } finally {
      if (mine === this.statsRequest) this.classifying.set(false);
    }
  }

  private say(message: string): void {
    this.notice.set(message);
    setTimeout(() => this.notice() === message && this.notice.set(''), 7000);
  }
}
