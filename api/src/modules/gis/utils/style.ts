import { BadRequestException } from '@nestjs/common';

/**
 * The styling configuration of a layer, as edited on the styling screen. Nothing in it is specific to a file: attributes
 * are named, and must exist in the layer. The map compiles it to MapLibre layers; the API only checks and stores it.
 */
export type GeometryType = 'POINT' | 'LINE' | 'POLYGON';

export interface LayerAttribute {
  name: string;
  type: 'number' | 'string' | 'boolean';
  count: number;
  distinct: number;
  min?: number;
  max?: number;
  top: { value: string | number | boolean; count: number }[];
}

export interface SymbolStyle {
  fillColor: string;
  fillOpacity: number;
  strokeColor: string;
  strokeWidth: number;
  strokeOpacity: number;
  strokeDash: 'solid' | 'dash' | 'dot';
  pointShape: 'circle' | 'square' | 'triangle' | 'diamond' | 'star' | 'cross';
  pointSize: number;
}

export type RuleOp =
  | 'eq'
  | 'ne'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'contains'
  | 'empty'
  | 'not_empty';

export interface RuleCondition {
  attribute: string;
  op: RuleOp;
  value?: string | number | boolean;
}

export type Renderer =
  | { type: 'single' }
  | {
      type: 'categorized';
      attribute: string;
      categories: {
        value: string | number | boolean;
        label: string;
        symbol: Partial<SymbolStyle>;
      }[];
    }
  | {
      type: 'graduated';
      attribute: string;
      method: 'equal' | 'quantile' | 'manual';
      classes: {
        min: number;
        max: number;
        label: string;
        symbol: Partial<SymbolStyle>;
      }[];
    }
  | {
      type: 'rules';
      rules: {
        label: string;
        match: 'all' | 'any';
        conditions: RuleCondition[];
        symbol: Partial<SymbolStyle>;
      }[];
    };

export interface LabelStyle {
  enabled: boolean;
  attribute: string | null;
  size: number;
  color: string;
  haloColor: string;
  haloWidth: number;
  placement: 'center' | 'above' | 'below' | 'left' | 'right' | 'along';
  minZoom: number;
  maxZoom: number;
  allowOverlap: boolean;
}

export interface LayerStyle {
  version: 1;
  visible: boolean;
  opacity: number;
  minZoom: number;
  maxZoom: number;
  symbol: SymbolStyle;
  renderer: Renderer;
  label: LabelStyle;
  /** 3D view: polygons rise to a height taken from an attribute (times a factor) or to a fixed height in metres. */
  extrusion: {
    enabled: boolean;
    attribute: string | null;
    height: number;
    factor: number;
  };
}

/** Colours a new layer starts with; consecutive layers get different ones. */
const PALETTE = [
  '#0b5a4f',
  '#c2410c',
  '#1d4ed8',
  '#7e22ce',
  '#b91c1c',
  '#0e7490',
  '#a16207',
  '#be185d',
];

export function defaultStyle(geometry: GeometryType, seed: number): LayerStyle {
  const colour = PALETTE[Math.abs(seed) % PALETTE.length]!;
  return {
    version: 1,
    visible: true,
    opacity: 1,
    minZoom: 0,
    maxZoom: 24,
    symbol: {
      fillColor: colour,
      fillOpacity: geometry === 'POLYGON' ? 0.35 : 1,
      strokeColor: geometry === 'POINT' ? '#ffffff' : colour,
      strokeWidth: geometry === 'LINE' ? 2.5 : 1.5,
      strokeOpacity: 1,
      strokeDash: 'solid',
      pointShape: 'circle',
      pointSize: 6,
    },
    renderer: { type: 'single' },
    label: {
      enabled: false,
      attribute: null,
      size: 12,
      color: '#17211e',
      haloColor: '#ffffff',
      haloWidth: 1.5,
      placement:
        geometry === 'LINE'
          ? 'along'
          : geometry === 'POINT'
            ? 'above'
            : 'center',
      minZoom: 0,
      maxZoom: 24,
      allowOverlap: false,
    },
    extrusion: { enabled: false, attribute: null, height: 10, factor: 1 },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Validation. The stored style is rebuilt from the request field by field: an unknown key is dropped, a wrong value is
// refused with a message that names it. Nothing the browser sends is stored as it came.
// ---------------------------------------------------------------------------------------------------------------------
const MAX_CATEGORIES = 250;
const MAX_CLASSES = 12;
const MAX_RULES = 40;
const MAX_CONDITIONS = 8;

const bad = (message: string): never => {
  throw new BadRequestException(`Style: ${message}`);
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function object(value: unknown, what: string): Record<string, unknown> {
  return isObject(value) ? value : bad(`${what} is missing or not an object`);
}

function colour(value: unknown, what: string): string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)
    ? value.toLowerCase()
    : bad(`${what} must be a colour like #1a2b3c`);
}

function num(value: unknown, what: string, min: number, max: number): number {
  return typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max
    ? value
    : bad(`${what} must be a number from ${min} to ${max}`);
}

function bool(value: unknown, what: string): boolean {
  return typeof value === 'boolean'
    ? value
    : bad(`${what} must be true or false`);
}

function oneOf<T extends string>(
  value: unknown,
  what: string,
  allowed: readonly T[],
): T {
  return allowed.includes(value as T)
    ? (value as T)
    : bad(`${what} must be one of ${allowed.join(', ')}`);
}

function text(value: unknown, what: string, max = 120): string {
  return typeof value === 'string' && value.length <= max
    ? value
    : bad(`${what} must be text of at most ${max} characters`);
}

function scalar(value: unknown, what: string): string | number | boolean {
  if (typeof value === 'string' && value.length <= 500) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'boolean') return value;
  return bad(`${what} must be a text, a number or true/false`);
}

function list(value: unknown, what: string, max: number): unknown[] {
  return Array.isArray(value) && value.length <= max
    ? value
    : bad(`${what} must be a list of at most ${max} entries`);
}

const DASHES = ['solid', 'dash', 'dot'] as const;
const SHAPES = [
  'circle',
  'square',
  'triangle',
  'diamond',
  'star',
  'cross',
] as const;
const PLACEMENTS = [
  'center',
  'above',
  'below',
  'left',
  'right',
  'along',
] as const;
const OPS = [
  'eq',
  'ne',
  'gt',
  'gte',
  'lt',
  'lte',
  'contains',
  'empty',
  'not_empty',
] as const;

/** Any subset of a symbol: only the properties that are present are checked and kept. */
function partialSymbol(value: unknown, what: string): Partial<SymbolStyle> {
  const input = object(value, what);
  const out: Partial<SymbolStyle> = {};
  if (input['fillColor'] !== undefined)
    out.fillColor = colour(input['fillColor'], `${what} fill colour`);
  if (input['fillOpacity'] !== undefined)
    out.fillOpacity = num(input['fillOpacity'], `${what} fill opacity`, 0, 1);
  if (input['strokeColor'] !== undefined)
    out.strokeColor = colour(input['strokeColor'], `${what} outline colour`);
  if (input['strokeWidth'] !== undefined)
    out.strokeWidth = num(input['strokeWidth'], `${what} outline width`, 0, 30);
  if (input['strokeOpacity'] !== undefined)
    out.strokeOpacity = num(
      input['strokeOpacity'],
      `${what} outline opacity`,
      0,
      1,
    );
  if (input['strokeDash'] !== undefined)
    out.strokeDash = oneOf(input['strokeDash'], `${what} line pattern`, DASHES);
  if (input['pointShape'] !== undefined)
    out.pointShape = oneOf(input['pointShape'], `${what} point shape`, SHAPES);
  if (input['pointSize'] !== undefined)
    out.pointSize = num(input['pointSize'], `${what} point size`, 1, 60);
  return out;
}

function fullSymbol(value: unknown): SymbolStyle {
  const symbol = partialSymbol(value, 'symbol');
  const keys: (keyof SymbolStyle)[] = [
    'fillColor',
    'fillOpacity',
    'strokeColor',
    'strokeWidth',
    'strokeOpacity',
    'strokeDash',
    'pointShape',
    'pointSize',
  ];
  for (const key of keys) {
    if (symbol[key] === undefined) bad(`symbol is missing ${key}`);
  }
  return symbol as SymbolStyle;
}

export function validateStyle(
  input: unknown,
  attributes: LayerAttribute[],
): LayerStyle {
  const style = object(input, 'the style');
  const byName = new Map(
    attributes.map((attribute) => [attribute.name, attribute]),
  );
  const attribute = (value: unknown, what: string, numeric = false): string => {
    const found = typeof value === 'string' ? byName.get(value) : undefined;
    if (!found)
      return bad(
        `${what}: the layer has no attribute "${String(value).slice(0, 60)}"`,
      );
    if (numeric && found.type !== 'number')
      return bad(`${what}: "${found.name}" is not a number`);
    return found.name;
  };

  const minZoom = num(style['minZoom'], 'minimum zoom', 0, 24);
  const maxZoom = num(style['maxZoom'], 'maximum zoom', 0, 24);
  if (minZoom > maxZoom) bad('minimum zoom is above maximum zoom');

  const rendererInput = object(style['renderer'], 'renderer');
  const type = oneOf(rendererInput['type'], 'renderer type', [
    'single',
    'categorized',
    'graduated',
    'rules',
  ] as const);
  let renderer: Renderer;
  if (type === 'single') {
    renderer = { type };
  } else if (type === 'categorized') {
    renderer = {
      type,
      attribute: attribute(rendererInput['attribute'], 'categories'),
      categories: list(
        rendererInput['categories'],
        'categories',
        MAX_CATEGORIES,
      ).map((entry, index) => {
        const category = object(entry, `category ${index + 1}`);
        return {
          value: scalar(category['value'], `category ${index + 1} value`),
          label: text(category['label'], `category ${index + 1} label`),
          symbol: partialSymbol(category['symbol'], `category ${index + 1}`),
        };
      }),
    };
  } else if (type === 'graduated') {
    const classes = list(rendererInput['classes'], 'classes', MAX_CLASSES).map(
      (entry, index) => {
        const range = object(entry, `class ${index + 1}`);
        const min = num(range['min'], `class ${index + 1} from`, -1e15, 1e15);
        const max = num(range['max'], `class ${index + 1} to`, -1e15, 1e15);
        if (min > max) bad(`class ${index + 1}: "from" is above "to"`);
        return {
          min,
          max,
          label: text(range['label'], `class ${index + 1} label`),
          symbol: partialSymbol(range['symbol'], `class ${index + 1}`),
        };
      },
    );
    if (classes.length === 0) bad('a graduated style needs at least one class');
    renderer = {
      type,
      attribute: attribute(rendererInput['attribute'], 'classes', true),
      method: oneOf(rendererInput['method'], 'class method', [
        'equal',
        'quantile',
        'manual',
      ] as const),
      classes,
    };
  } else {
    renderer = {
      type,
      rules: list(rendererInput['rules'], 'rules', MAX_RULES).map(
        (entry, index) => {
          const rule = object(entry, `rule ${index + 1}`);
          const conditions = list(
            rule['conditions'],
            `rule ${index + 1} conditions`,
            MAX_CONDITIONS,
          ).map((raw) => {
            const condition = object(raw, `a condition of rule ${index + 1}`);
            const op = oneOf(
              condition['op'],
              `rule ${index + 1} comparison`,
              OPS,
            );
            const numeric = ['gt', 'gte', 'lt', 'lte'].includes(op);
            const out: RuleCondition = {
              attribute: attribute(
                condition['attribute'],
                `rule ${index + 1}`,
                numeric,
              ),
              op,
            };
            if (op !== 'empty' && op !== 'not_empty') {
              out.value = numeric
                ? num(
                    condition['value'],
                    `rule ${index + 1} value`,
                    -1e15,
                    1e15,
                  )
                : scalar(condition['value'], `rule ${index + 1} value`);
            }
            return out;
          });
          if (conditions.length === 0)
            bad(`rule ${index + 1} needs at least one condition`);
          return {
            label: text(rule['label'], `rule ${index + 1} label`),
            match: oneOf(rule['match'], `rule ${index + 1} match`, [
              'all',
              'any',
            ] as const),
            conditions,
            symbol: partialSymbol(rule['symbol'], `rule ${index + 1}`),
          };
        },
      ),
    };
  }

  const labelInput = object(style['label'], 'label');
  const labelEnabled = bool(labelInput['enabled'], 'label on/off');
  const labelAttribute =
    labelInput['attribute'] === null || labelInput['attribute'] === undefined
      ? null
      : attribute(labelInput['attribute'], 'label');
  if (labelEnabled && labelAttribute === null)
    bad('choose the attribute to label with');
  const labelMin = num(labelInput['minZoom'], 'label minimum zoom', 0, 24);
  const labelMax = num(labelInput['maxZoom'], 'label maximum zoom', 0, 24);
  if (labelMin > labelMax)
    bad('label minimum zoom is above label maximum zoom');

  const extrusionInput = object(style['extrusion'], 'extrusion');
  return {
    version: 1,
    visible: bool(style['visible'], 'visible'),
    opacity: num(style['opacity'], 'opacity', 0, 1),
    minZoom,
    maxZoom,
    symbol: fullSymbol(style['symbol']),
    renderer,
    label: {
      enabled: labelEnabled,
      attribute: labelAttribute,
      size: num(labelInput['size'], 'label size', 6, 48),
      color: colour(labelInput['color'], 'label colour'),
      haloColor: colour(labelInput['haloColor'], 'label outline colour'),
      haloWidth: num(labelInput['haloWidth'], 'label outline width', 0, 6),
      placement: oneOf(labelInput['placement'], 'label placement', PLACEMENTS),
      minZoom: labelMin,
      maxZoom: labelMax,
      allowOverlap: bool(labelInput['allowOverlap'], 'label overlap'),
    },
    extrusion: {
      enabled: bool(extrusionInput['enabled'], '3D on/off'),
      attribute:
        extrusionInput['attribute'] === null ||
        extrusionInput['attribute'] === undefined
          ? null
          : attribute(extrusionInput['attribute'], '3D height', true),
      height: num(extrusionInput['height'], '3D height', 0, 10000),
      factor: num(extrusionInput['factor'], '3D height factor', 0.001, 10000),
    },
  };
}

/** The attributes a style reads, which is what a map tile of the layer has to carry. */
export function styleAttributes(style: LayerStyle): string[] {
  const names = new Set<string>();
  const { renderer } = style;
  if (renderer.type === 'categorized' || renderer.type === 'graduated') {
    names.add(renderer.attribute);
  } else if (renderer.type === 'rules') {
    renderer.rules.forEach((rule) =>
      rule.conditions.forEach((condition) => names.add(condition.attribute)),
    );
  }
  if (style.label.enabled && style.label.attribute)
    names.add(style.label.attribute);
  if (style.extrusion.enabled && style.extrusion.attribute)
    names.add(style.extrusion.attribute);
  return [...names];
}

/**
 * The style as a caller who may not see the `hidden` attributes gets it: a renderer that reads one of them falls back to
 * the single symbol, and a label or 3D height taken from one is switched off. Otherwise the style would show the hidden
 * attribute's name and, in its categories and rules, its values.
 */
export function maskStyle(style: LayerStyle, hidden: string[]): LayerStyle {
  if (hidden.length === 0) return style;
  const hides = (name: string | null) => name !== null && hidden.includes(name);
  const { renderer, label, extrusion } = style;
  const rendererHides =
    renderer.type === 'rules'
      ? renderer.rules.some((rule) =>
          rule.conditions.some((condition) => hides(condition.attribute)),
        )
      : renderer.type !== 'single' && hides(renderer.attribute);
  return {
    ...style,
    renderer: rendererHides ? { type: 'single' } : renderer,
    label: hides(label.attribute)
      ? { ...label, enabled: false, attribute: null }
      : label,
    extrusion: hides(extrusion.attribute)
      ? { ...extrusion, enabled: false, attribute: null }
      : extrusion,
  };
}
