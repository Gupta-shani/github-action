/**
 * The styling configuration of a layer. The same shape as the API stores (api/src/gis/style.ts): the API checks it,
 * the map compiles it (style-compiler.ts). Nothing in it is specific to a file: attributes are referred to by name.
 */
export interface LayerAttribute {
  name: string;
  type: 'number' | 'string' | 'boolean';
  count: number;
  distinct: number;
  min?: number;
  max?: number;
  top: { value: string | number | boolean; count: number }[];
}

export type PointShape = 'circle' | 'square' | 'triangle' | 'diamond' | 'star' | 'cross';
export const POINT_SHAPES: PointShape[] = [
  'circle',
  'square',
  'triangle',
  'diamond',
  'star',
  'cross',
];

export interface SymbolStyle {
  fillColor: string;
  fillOpacity: number;
  strokeColor: string;
  strokeWidth: number;
  strokeOpacity: number;
  strokeDash: 'solid' | 'dash' | 'dot';
  pointShape: PointShape;
  pointSize: number;
}

export type RuleOp = 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains' | 'empty' | 'not_empty';

export const RULE_OPS: { op: RuleOp; label: string; numeric?: boolean; noValue?: boolean }[] = [
  { op: 'eq', label: 'is' },
  { op: 'ne', label: 'is not' },
  { op: 'contains', label: 'contains' },
  { op: 'gt', label: 'greater than', numeric: true },
  { op: 'gte', label: 'at least', numeric: true },
  { op: 'lt', label: 'less than', numeric: true },
  { op: 'lte', label: 'at most', numeric: true },
  { op: 'empty', label: 'is empty', noValue: true },
  { op: 'not_empty', label: 'has a value', noValue: true },
];

export interface RuleCondition {
  attribute: string;
  op: RuleOp;
  value?: string | number | boolean;
}

export interface Category {
  value: string | number | boolean;
  label: string;
  symbol: Partial<SymbolStyle>;
}

export interface ClassRange {
  min: number;
  max: number;
  label: string;
  symbol: Partial<SymbolStyle>;
}

export interface StyleRule {
  label: string;
  match: 'all' | 'any';
  conditions: RuleCondition[];
  symbol: Partial<SymbolStyle>;
}

export type Renderer =
  | { type: 'single' }
  | { type: 'categorized'; attribute: string; categories: Category[] }
  | {
      type: 'graduated';
      attribute: string;
      method: 'equal' | 'quantile' | 'manual';
      classes: ClassRange[];
    }
  | { type: 'rules'; rules: StyleRule[] };

export type LabelPlacement = 'center' | 'above' | 'below' | 'left' | 'right' | 'along';

export interface LabelStyle {
  enabled: boolean;
  attribute: string | null;
  size: number;
  color: string;
  haloColor: string;
  haloWidth: number;
  placement: LabelPlacement;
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
  extrusion: { enabled: boolean; attribute: string | null; height: number; factor: number };
}

/** The attributes a style reads: what a map tile of the layer has to carry. */
export function styleAttributes(style: LayerStyle): string[] {
  const names = new Set<string>();
  const { renderer } = style;
  if (renderer.type === 'categorized' || renderer.type === 'graduated') {
    if (renderer.attribute) names.add(renderer.attribute);
  } else if (renderer.type === 'rules') {
    renderer.rules.forEach((rule) =>
      rule.conditions.forEach((condition) => condition.attribute && names.add(condition.attribute)),
    );
  }
  if (style.label.enabled && style.label.attribute) names.add(style.label.attribute);
  if (style.extrusion.enabled && style.extrusion.attribute) names.add(style.extrusion.attribute);
  return [...names].sort();
}

/** Colour ramps for classes (light to dark) and palettes for categories. */
export const RAMPS: { name: string; colors: [string, string, string] }[] = [
  { name: 'Green', colors: ['#e5f5e0', '#74c476', '#00441b'] },
  { name: 'Blue', colors: ['#deebf7', '#6baed6', '#08306b'] },
  { name: 'Orange to red', colors: ['#fff5d6', '#fd8d3c', '#7f0000'] },
  { name: 'Purple', colors: ['#f2e9f7', '#9e7bc4', '#3f007d'] },
  { name: 'Red to green', colors: ['#c2281d', '#f7e08b', '#1a7a37'] },
  { name: 'Blue to red', colors: ['#2166ac', '#f7f7f7', '#b2182b'] },
];

export const PALETTES: { name: string; colors: string[] }[] = [
  {
    name: 'Bold',
    colors: [
      '#0b5a4f',
      '#c2410c',
      '#1d4ed8',
      '#7e22ce',
      '#b91c1c',
      '#0e7490',
      '#a16207',
      '#be185d',
      '#4d7c0f',
      '#475569',
      '#9a3412',
      '#3730a3',
    ],
  },
  {
    name: 'Soft',
    colors: [
      '#8dd3c7',
      '#fdb462',
      '#80b1d3',
      '#bebada',
      '#fb8072',
      '#b3de69',
      '#fccde5',
      '#d9d9d9',
      '#bc80bd',
      '#ccebc5',
      '#ffed6f',
      '#ffffb3',
    ],
  },
  {
    name: 'Earth',
    colors: [
      '#7f5539',
      '#b08968',
      '#606c38',
      '#283618',
      '#bc6c25',
      '#dda15e',
      '#6b705c',
      '#a5a58d',
      '#3a5a40',
      '#588157',
      '#cb997e',
      '#9c6644',
    ],
  },
];

const hex = (value: number) => Math.round(value).toString(16).padStart(2, '0');
const rgb = (color: string): [number, number, number] =>
  [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)) as [number, number, number];

/** `count` colours along a three-stop ramp. */
export function rampColors(ramp: [string, string, string], count: number): string[] {
  const stops = ramp.map(rgb);
  return Array.from({ length: count }, (_, index) => {
    const t = count === 1 ? 0.5 : index / (count - 1);
    const [from, to, local] =
      t <= 0.5 ? [stops[0]!, stops[1]!, t * 2] : [stops[1]!, stops[2]!, (t - 0.5) * 2];
    return `#${from.map((channel, i) => hex(channel + (to[i]! - channel) * local)).join('')}`;
  });
}

/** A number as people read it: no noise digits, thousands grouped the Indian way. */
export function formatNumber(value: number): string {
  const digits =
    Math.abs(value) >= 100 || Number.isInteger(value) ? 0 : Math.abs(value) >= 1 ? 2 : 4;
  return value.toLocaleString('en-IN', { maximumFractionDigits: digits });
}
