import type { ExpressionSpecification, FilterSpecification, LayerSpecification } from 'maplibre-gl';
import type { GeometryType } from '../../core/services/gis.service';
import {
  type LayerAttribute,
  type LayerStyle,
  type PointShape,
  type RuleCondition,
  type SymbolStyle,
  formatNumber,
} from './style.model';

/** What the compiler needs to know about a layer. */
export interface StyledLayer {
  id: number;
  geometryType: GeometryType;
  style: LayerStyle;
  attributes: LayerAttribute[];
  /** Colours of surveyed plots (Configuration), over the style; the map marks each surveyed plot in feature-state "survey". */
  surveyColours?: SurveyColours | null;
}

export interface SurveyColours {
  approved: string;
  waiting: string;
}

/**
 * A plot's colour: the survey colour where the map marks it surveyed (feature-state, set from a small list per layer),
 * else what the style says. Feature-state, not a tile attribute: tiles stay cached when a survey comes in.
 */
function surveyed(layer: StyledLayer, base: string | Expr): string | Expr {
  const colours = layer.surveyColours;
  if (!colours) return base;
  return expr([
    'match',
    ['feature-state', 'survey'],
    'approved',
    colours.approved,
    'waiting',
    colours.waiting,
    base,
  ]);
}

/**
 * How solid a surveyed plot's colour is at least. The survey colour is the plot's fill, and many layers are outlines
 * only (fill opacity 0): without a floor a surveyed plot would look the same as any other.
 */
export const SURVEY_FILL_OPACITY = 0.6;

/** The fill opacity: at least SURVEY_FILL_OPACITY where the map marks the plot surveyed, else what the style says. */
function surveyedOpacity(layer: StyledLayer, base: number | Expr): number | Expr {
  if (!layer.surveyColours) return base;
  return expr([
    'match',
    ['feature-state', 'survey'],
    ['approved', 'waiting'],
    ['max', base, SURVEY_FILL_OPACITY],
    base,
  ]);
}

export interface LegendEntry {
  label: string;
  symbol: SymbolStyle;
}

export const MAP_FONT = ['Noto Sans Regular'];
export const HIGHLIGHT = '#ffd60a';

type Expr = ExpressionSpecification;
const expr = (value: unknown[]): Expr => value as unknown as Expr;

const get = (attribute: string): Expr => expr(['get', attribute]);
const text = (attribute: string): Expr => expr(['to-string', get(attribute)]);
const number = (attribute: string): Expr => expr(['to-number', get(attribute)]);

const isNumeric = (attributes: LayerAttribute[], name: string): boolean =>
  attributes.find((attribute) => attribute.name === name)?.type === 'number';

/** One condition of a rule or of a map filter, as a MapLibre boolean expression. */
function condition({ attribute, op, value }: RuleCondition, attributes: LayerAttribute[]): Expr {
  const has: Expr = expr(['has', attribute]);
  const numeric = isNumeric(attributes, attribute) && Number.isFinite(Number(value));
  switch (op) {
    case 'empty':
      return expr(['!', has]);
    case 'not_empty':
      return has;
    case 'eq':
      return numeric
        ? expr(['all', has, ['==', number(attribute), Number(value)]])
        : expr(['==', text(attribute), String(value ?? '')]);
    case 'ne':
      return numeric
        ? expr(['any', ['!', has], ['!=', number(attribute), Number(value)]])
        : expr(['!=', text(attribute), String(value ?? '')]);
    case 'contains':
      return expr(['in', String(value ?? '').toLowerCase(), ['downcase', text(attribute)]]);
    default: {
      const operator = { gt: '>', gte: '>=', lt: '<', lte: '<=' }[op];
      return expr(['all', has, [operator, number(attribute), Number(value)]]);
    }
  }
}

/** The filter of the attribute table, applied to the map. No conditions = no filter. */
export function filterExpression(
  conditions: RuleCondition[],
  attributes: LayerAttribute[],
): FilterSpecification | undefined {
  const usable = conditions.filter((entry) => entry.attribute);
  return usable.length === 0
    ? undefined
    : (expr([
        'all',
        ...usable.map((entry) => condition(entry, attributes)),
      ]) as FilterSpecification);
}

/**
 * The value of one symbol property for every feature: the layer's own symbol, overridden by the category, class or rule
 * the feature falls in. A plain value when nothing overrides it (cheaper for the map than an expression).
 */
function property<K extends keyof SymbolStyle>(layer: StyledLayer, key: K): SymbolStyle[K] | Expr {
  const { renderer, symbol } = layer.style;
  const base = symbol[key];
  if (renderer.type === 'categorized') {
    const cases: unknown[] = [];
    const seen = new Set<string>();
    for (const category of renderer.categories) {
      const label = String(category.value);
      if (category.symbol[key] === undefined || seen.has(label)) continue;
      seen.add(label);
      cases.push(label, category.symbol[key]);
    }
    return cases.length === 0 || !renderer.attribute
      ? base
      : expr(['match', text(renderer.attribute), ...cases, base]);
  }
  if (renderer.type === 'graduated') {
    const cases: unknown[] = [];
    renderer.classes.forEach((range, index) => {
      if (range.symbol[key] === undefined) return;
      const last = index === renderer.classes.length - 1;
      cases.push(
        [
          'all',
          ['has', renderer.attribute],
          ['>=', number(renderer.attribute), range.min],
          [last ? '<=' : '<', number(renderer.attribute), range.max],
        ],
        range.symbol[key],
      );
    });
    return cases.length === 0 || !renderer.attribute ? base : expr(['case', ...cases, base]);
  }
  if (renderer.type === 'rules') {
    const cases: unknown[] = [];
    for (const rule of renderer.rules) {
      const conditions = rule.conditions.filter((entry) => entry.attribute);
      if (rule.symbol[key] === undefined || conditions.length === 0) continue;
      cases.push(
        [rule.match, ...conditions.map((entry) => condition(entry, layer.attributes))],
        rule.symbol[key],
      );
    }
    return cases.length === 0 ? base : expr(['case', ...cases, base]);
  }
  return base;
}

const DASH: Record<SymbolStyle['strokeDash'], number[] | undefined> = {
  solid: undefined,
  dash: [4, 2.5],
  dot: [0.6, 2],
};

/** Every point shape that the layer can draw, to decide between the fast circle layer and the icon layer. */
function shapesUsed(style: LayerStyle): Set<PointShape> {
  const shapes = new Set<PointShape>([style.symbol.pointShape]);
  const { renderer } = style;
  const overrides =
    renderer.type === 'categorized'
      ? renderer.categories
      : renderer.type === 'graduated'
        ? renderer.classes
        : renderer.type === 'rules'
          ? renderer.rules
          : [];
  overrides.forEach((entry) => entry.symbol.pointShape && shapes.add(entry.symbol.pointShape));
  return shapes;
}

export const layerIds = (id: number) => ({
  source: `gis-${id}`,
  fill: `gis-${id}-fill`,
  extrusion: `gis-${id}-3d`,
  line: `gis-${id}-line`,
  point: `gis-${id}-point`,
  highlight: `gis-${id}-hl`,
  label: `gis-${id}-label`,
});

export interface CompileOptions {
  /** What the person looking at the map set for themselves, on top of the saved style. */
  visible: boolean;
  opacity: number;
  threeD: boolean;
  filter?: FilterSpecification | undefined;
  /** The source the layers read: a vector tile source (with source-layer) or, for an upload preview, GeoJSON. */
  source: string;
  sourceLayer?: string;
}

/**
 * The MapLibre layers of one GIS layer, bottom first: surface, outline or line, points, then (kept above every other
 * layer by the map) highlight and labels. Geometry decides which exist; the style decides how they look.
 */
export function compileLayer(layer: StyledLayer, options: CompileOptions): LayerSpecification[] {
  const { style, geometryType } = layer;
  const ids = layerIds(layer.id);
  const opacity = style.opacity * options.opacity;
  const shown = style.visible && options.visible;
  const common = {
    source: options.source,
    ...(options.sourceLayer ? { 'source-layer': options.sourceLayer } : {}),
    minzoom: style.minZoom,
    maxzoom: style.maxZoom,
    ...(options.filter ? { filter: options.filter } : {}),
  };
  const visibility = (on: boolean) => ({
    visibility: on ? ('visible' as const) : ('none' as const),
  });
  const scaled = (value: number | Expr): number | Expr =>
    typeof value === 'number' ? value * opacity : expr(['*', value, opacity]);
  const out: LayerSpecification[] = [];

  if (geometryType === 'POLYGON') {
    const extruded = options.threeD && style.extrusion.enabled;
    out.push({
      id: ids.fill,
      type: 'fill',
      ...common,
      layout: visibility(shown && !extruded),
      paint: {
        'fill-color': surveyed(layer, property(layer, 'fillColor')),
        'fill-opacity': scaled(surveyedOpacity(layer, property(layer, 'fillOpacity'))),
      },
    });
    if (extruded) {
      const { attribute, height, factor } = style.extrusion;
      out.push({
        id: ids.extrusion,
        type: 'fill-extrusion',
        ...common,
        layout: visibility(shown),
        paint: {
          'fill-extrusion-color': surveyed(layer, property(layer, 'fillColor')),
          'fill-extrusion-opacity':
            Math.max(0.2, Math.min(1, style.symbol.fillOpacity + 0.4)) * opacity,
          'fill-extrusion-height': attribute
            ? expr(['*', ['max', 0, ['to-number', get(attribute), 0]], factor])
            : height,
        },
      });
    }
  }
  if (geometryType === 'POLYGON' || geometryType === 'LINE') {
    const dash = DASH[style.symbol.strokeDash];
    out.push({
      id: ids.line,
      type: 'line',
      ...common,
      layout: {
        ...visibility(shown && style.symbol.strokeWidth > 0),
        'line-join': 'round',
        'line-cap': dash ? 'butt' : 'round',
      },
      paint: {
        'line-color':
          geometryType === 'LINE'
            ? surveyed(layer, property(layer, 'strokeColor'))
            : property(layer, 'strokeColor'),
        'line-width': property(layer, 'strokeWidth'),
        'line-opacity': scaled(property(layer, 'strokeOpacity')),
        ...(dash ? { 'line-dasharray': dash } : {}),
      },
    });
  }
  if (geometryType === 'POINT') {
    const shapes = shapesUsed(style);
    if (shapes.size === 1 && shapes.has('circle')) {
      out.push({
        id: ids.point,
        type: 'circle',
        ...common,
        layout: visibility(shown),
        paint: {
          'circle-radius': property(layer, 'pointSize'),
          'circle-color': surveyed(layer, property(layer, 'fillColor')),
          'circle-opacity': scaled(surveyedOpacity(layer, property(layer, 'fillOpacity'))),
          'circle-stroke-color': property(layer, 'strokeColor'),
          'circle-stroke-width': property(layer, 'strokeWidth'),
          'circle-stroke-opacity': scaled(property(layer, 'strokeOpacity')),
        },
      });
    } else {
      const shape = property(layer, 'pointShape');
      const size = property(layer, 'pointSize');
      out.push({
        id: ids.point,
        type: 'symbol',
        ...common,
        layout: {
          ...visibility(shown),
          'icon-image':
            typeof shape === 'string' ? `shape-${shape}` : expr(['concat', 'shape-', shape]),
          // The shape fills 40 px of its 64 px image; pointSize is its radius on the map.
          'icon-size': typeof size === 'number' ? size / 20 : expr(['/', size, 20]),
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
        paint: {
          'icon-color': property(layer, 'fillColor'),
          'icon-opacity': scaled(property(layer, 'fillOpacity')),
          'icon-halo-color': property(layer, 'strokeColor'),
          'icon-halo-width': property(layer, 'strokeWidth'),
        },
      });
    }
  }

  // Highlight of the selected features: drawn from the same tiles, shown only for the ids the map is given.
  const none: FilterSpecification = ['in', ['id'], ['literal', []]];
  out.push(
    geometryType === 'POINT'
      ? {
          id: ids.highlight,
          type: 'circle',
          source: common.source,
          ...(options.sourceLayer ? { 'source-layer': options.sourceLayer } : {}),
          filter: none,
          layout: visibility(shown),
          paint: {
            'circle-radius':
              typeof style.symbol.pointSize === 'number' ? style.symbol.pointSize + 5 : 11,
            'circle-color': HIGHLIGHT,
            'circle-opacity': 0.35,
            'circle-stroke-color': HIGHLIGHT,
            'circle-stroke-width': 3,
          },
        }
      : {
          id: ids.highlight,
          type: 'line',
          source: common.source,
          ...(options.sourceLayer ? { 'source-layer': options.sourceLayer } : {}),
          filter: none,
          layout: { ...visibility(shown), 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': HIGHLIGHT,
            'line-width': Math.max(4, style.symbol.strokeWidth + 3),
          },
        },
  );

  const { label } = style;
  if (label.enabled && label.attribute) {
    const along = label.placement === 'along' && geometryType !== 'POINT';
    const anchor = {
      center: 'center',
      above: 'bottom',
      below: 'top',
      left: 'right',
      right: 'left',
      along: 'center',
    }[label.placement] as 'center' | 'bottom' | 'top' | 'right' | 'left';
    const gap = geometryType === 'POINT' ? style.symbol.pointSize / label.size + 0.35 : 0.5;
    const offset = {
      center: [0, 0],
      above: [0, -gap],
      below: [0, gap],
      left: [-gap, 0],
      right: [gap, 0],
      along: [0, 0],
    }[label.placement] as [number, number];
    out.push({
      id: ids.label,
      type: 'symbol',
      ...common,
      minzoom: Math.max(style.minZoom, label.minZoom),
      maxzoom: Math.min(style.maxZoom, label.maxZoom),
      layout: {
        ...visibility(shown),
        'text-field': text(label.attribute),
        'text-font': MAP_FONT,
        'text-size': label.size,
        'text-anchor': anchor,
        'text-offset': offset,
        'text-max-width': 9,
        'symbol-placement': along ? (geometryType === 'LINE' ? 'line' : 'line') : 'point',
        'text-allow-overlap': label.allowOverlap,
        'text-ignore-placement': label.allowOverlap,
        'text-optional': true,
      },
      paint: {
        'text-color': label.color,
        'text-halo-color': label.haloColor,
        'text-halo-width': label.haloWidth,
        'text-opacity': opacity,
      },
    });
  }
  return out;
}

/** The legend of a layer, read from its style: one entry per category, class or rule, and "Other" for the rest. */
export function legend(style: LayerStyle): { title: string | null; entries: LegendEntry[] } {
  const { renderer, symbol } = style;
  const entry = (label: string, override: Partial<SymbolStyle> = {}): LegendEntry => ({
    label,
    symbol: { ...symbol, ...override },
  });
  switch (renderer.type) {
    case 'categorized':
      return {
        title: renderer.attribute,
        entries: [
          ...renderer.categories.map((category) =>
            entry(category.label || String(category.value), category.symbol),
          ),
          entry('Other'),
        ],
      };
    case 'graduated':
      return {
        title: renderer.attribute,
        entries: renderer.classes.map((range) =>
          entry(
            range.label || `${formatNumber(range.min)} to ${formatNumber(range.max)}`,
            range.symbol,
          ),
        ),
      };
    case 'rules':
      return {
        title: null,
        entries: [
          ...renderer.rules.map((rule) => entry(rule.label || 'Rule', rule.symbol)),
          entry('Other'),
        ],
      };
    default:
      return { title: null, entries: [entry('')] };
  }
}
