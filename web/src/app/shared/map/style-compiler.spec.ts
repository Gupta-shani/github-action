import type { LayerSpecification } from 'maplibre-gl';
import {
  SURVEY_FILL_OPACITY,
  type StyledLayer,
  compileLayer,
  filterExpression,
  legend,
} from './style-compiler';
import type { LayerAttribute, LayerStyle } from './style.model';

const attributes: LayerAttribute[] = [
  { name: 'LANDUSE', type: 'string', count: 10, distinct: 3, top: [] },
  { name: 'POPULATION', type: 'number', count: 10, distinct: 10, min: 0, max: 100, top: [] },
];

const base = (): LayerStyle => ({
  version: 1,
  visible: true,
  opacity: 1,
  minZoom: 0,
  maxZoom: 24,
  symbol: {
    fillColor: '#111111',
    fillOpacity: 0.5,
    strokeColor: '#222222',
    strokeWidth: 2,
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
    color: '#000000',
    haloColor: '#ffffff',
    haloWidth: 1,
    placement: 'center',
    minZoom: 0,
    maxZoom: 24,
    allowOverlap: false,
  },
  extrusion: { enabled: false, attribute: null, height: 10, factor: 1 },
});

const compile = (layer: Partial<StyledLayer>, threeD = false) =>
  compileLayer(
    { id: 7, geometryType: 'POLYGON', style: base(), attributes, ...layer },
    { visible: true, opacity: 1, threeD, source: 'gis-7', sourceLayer: 'layer' },
  );
const byId = (layers: LayerSpecification[], suffix: string) =>
  layers.find((layer) => layer.id === `gis-7-${suffix}`);
const paint = (layer: LayerSpecification | undefined) =>
  (layer as { paint: Record<string, unknown> }).paint;

describe('compileLayer', () => {
  it('draws what the geometry needs: surface and outline for areas, a line for lines, a point for points', () => {
    expect(compile({}).map((layer) => layer.type)).toEqual(['fill', 'line', 'line']);
    expect(compile({ geometryType: 'LINE' }).map((layer) => layer.type)).toEqual(['line', 'line']);
    expect(compile({ geometryType: 'POINT' }).map((layer) => layer.type)).toEqual([
      'circle',
      'circle',
    ]);
  });

  it('uses plain values for a single symbol', () => {
    expect(paint(byId(compile({}), 'fill'))).toEqual({
      'fill-color': '#111111',
      'fill-opacity': 0.5,
    });
  });

  it('draws surveyed plots in the admin colours and every other plot in the style', () => {
    const colours = { approved: '#16a34a', waiting: '#f59e0b' };
    const survey = (fallback: unknown) => [
      'match',
      ['feature-state', 'survey'],
      'approved',
      '#16a34a',
      'waiting',
      '#f59e0b',
      fallback,
    ];
    const area = compile({ surveyColours: colours });
    expect(paint(byId(area, 'fill'))['fill-color']).toEqual(survey('#111111'));
    expect(paint(byId(area, 'line'))['line-color']).toBe('#222222');
    const line = compile({ geometryType: 'LINE', surveyColours: colours });
    expect(paint(byId(line, 'line'))['line-color']).toEqual(survey('#222222'));
    const point = compile({ geometryType: 'POINT', surveyColours: colours });
    expect(paint(byId(point, 'point'))['circle-color']).toEqual(survey('#111111'));
    expect(paint(byId(compile({ surveyColours: null }), 'fill'))['fill-color']).toBe('#111111');
  });

  it('shows a surveyed plot even where the layer has no fill (outlines only)', () => {
    const colours = { approved: '#16a34a', waiting: '#f59e0b' };
    const style = { ...base(), symbol: { ...base().symbol, fillOpacity: 0 } };
    const floor = [
      '*',
      [
        'match',
        ['feature-state', 'survey'],
        ['approved', 'waiting'],
        ['max', 0, SURVEY_FILL_OPACITY],
        0,
      ],
      1,
    ];
    expect(paint(byId(compile({ style, surveyColours: colours }), 'fill'))['fill-opacity']).toEqual(
      floor,
    );
    const point = compile({ geometryType: 'POINT', style, surveyColours: colours });
    expect(paint(byId(point, 'point'))['circle-opacity']).toEqual(floor);
    expect(paint(byId(compile({ style, surveyColours: null }), 'fill'))['fill-opacity']).toBe(0);
  });

  it('colours categories by the value of any attribute, and everything else with the layer symbol', () => {
    const style: LayerStyle = {
      ...base(),
      renderer: {
        type: 'categorized',
        attribute: 'LANDUSE',
        categories: [
          { value: 'Forest', label: 'Forest', symbol: { fillColor: '#00aa00' } },
          { value: true, label: 'Yes', symbol: { fillColor: '#0000aa' } },
        ],
      },
    };
    expect(paint(byId(compile({ style }), 'fill'))['fill-color']).toEqual([
      'match',
      ['to-string', ['get', 'LANDUSE']],
      'Forest',
      '#00aa00',
      'true',
      '#0000aa',
      '#111111',
    ]);
  });

  it('puts a number in the class whose range holds it, the last class including its upper limit', () => {
    const style: LayerStyle = {
      ...base(),
      renderer: {
        type: 'graduated',
        attribute: 'POPULATION',
        method: 'equal',
        classes: [
          { min: 0, max: 50, label: 'low', symbol: { fillColor: '#eeeeee' } },
          { min: 50, max: 100, label: 'high', symbol: { fillColor: '#333333' } },
        ],
      },
    };
    const expression = paint(byId(compile({ style }), 'fill'))['fill-color'] as unknown[];
    expect(expression[0]).toBe('case');
    expect(JSON.stringify(expression[1])).toContain('"<",["to-number",["get","POPULATION"]],50');
    expect(JSON.stringify(expression[3])).toContain('"<=",["to-number",["get","POPULATION"]],100');
    expect(expression.at(-1)).toBe('#111111');
  });

  it('applies rules in order, comparing numbers as numbers and text as text', () => {
    const style: LayerStyle = {
      ...base(),
      renderer: {
        type: 'rules',
        rules: [
          {
            label: 'big forest',
            match: 'all',
            conditions: [
              { attribute: 'LANDUSE', op: 'eq', value: 'Forest' },
              { attribute: 'POPULATION', op: 'gt', value: 10 },
            ],
            symbol: { fillColor: '#00ff00' },
          },
          {
            label: 'no name',
            match: 'any',
            conditions: [{ attribute: 'LANDUSE', op: 'empty' }],
            symbol: { fillColor: '#ff0000' },
          },
        ],
      },
    };
    const expression = paint(byId(compile({ style }), 'fill'))['fill-color'] as unknown[];
    expect(expression[1]).toEqual([
      'all',
      ['==', ['to-string', ['get', 'LANDUSE']], 'Forest'],
      ['all', ['has', 'POPULATION'], ['>', ['to-number', ['get', 'POPULATION']], 10]],
    ]);
    expect(expression[3]).toEqual(['any', ['!', ['has', 'LANDUSE']]]);
  });

  it('adds a label layer only when labels are on, and a 3D layer only in the 3D view', () => {
    expect(byId(compile({}), 'label')).toBeUndefined();
    const labelled = { ...base(), label: { ...base().label, enabled: true, attribute: 'LANDUSE' } };
    expect(byId(compile({ style: labelled }), 'label')?.type).toBe('symbol');
    const raised = {
      ...base(),
      extrusion: { enabled: true, attribute: 'POPULATION', height: 0, factor: 2 },
    };
    expect(byId(compile({ style: raised }), '3d')).toBeUndefined();
    expect(byId(compile({ style: raised }, true), '3d')?.type).toBe('fill-extrusion');
  });

  it('switches to icons when a point layer uses another shape than the circle', () => {
    const style = { ...base(), symbol: { ...base().symbol, pointShape: 'star' as const } };
    expect(byId(compile({ geometryType: 'POINT', style }), 'point')?.type).toBe('symbol');
  });
});

describe('legend', () => {
  it('lists every category and "Other"', () => {
    const style: LayerStyle = {
      ...base(),
      renderer: {
        type: 'categorized',
        attribute: 'LANDUSE',
        categories: [{ value: 'Forest', label: 'Forest', symbol: { fillColor: '#00aa00' } }],
      },
    };
    const key = legend(style);
    expect(key.title).toBe('LANDUSE');
    expect(key.entries.map((entry) => [entry.label, entry.symbol.fillColor])).toEqual([
      ['Forest', '#00aa00'],
      ['Other', '#111111'],
    ]);
  });
});

describe('filterExpression', () => {
  it('is absent without conditions and combines several with "all"', () => {
    expect(filterExpression([], attributes)).toBeUndefined();
    expect(
      filterExpression(
        [
          { attribute: 'LANDUSE', op: 'contains', value: 'For' },
          { attribute: 'POPULATION', op: 'lte', value: 5 },
        ],
        attributes,
      ),
    ).toEqual([
      'all',
      ['in', 'for', ['downcase', ['to-string', ['get', 'LANDUSE']]]],
      ['all', ['has', 'POPULATION'], ['<=', ['to-number', ['get', 'POPULATION']], 5]],
    ]);
  });
});
