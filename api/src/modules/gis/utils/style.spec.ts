import { describe, expect, it } from 'vitest';
import {
  type LayerAttribute,
  type LayerStyle,
  defaultStyle,
  maskStyle,
  styleAttributes,
  validateStyle,
} from './style.js';

const attributes: LayerAttribute[] = [
  { name: 'district', type: 'string', count: 10, distinct: 3, top: [] },
  {
    name: 'population',
    type: 'number',
    count: 10,
    distinct: 10,
    min: 1,
    max: 900,
    top: [],
  },
];
const base = () => defaultStyle('POLYGON', 1);

describe('validateStyle', () => {
  it('accepts the default style of every geometry type unchanged', () => {
    for (const geometry of ['POINT', 'LINE', 'POLYGON'] as const) {
      const style = defaultStyle(geometry, 3);
      expect(validateStyle(style, attributes)).toEqual(style);
    }
  });

  it('drops keys it does not know, so nothing unchecked is stored', () => {
    const stored = validateStyle(
      {
        ...base(),
        onclick: 'alert(1)',
        symbol: { ...base().symbol, extra: '<script>' },
      },
      attributes,
    );
    expect(JSON.stringify(stored)).not.toContain('alert');
    expect(JSON.stringify(stored)).not.toContain('script');
  });

  it('refuses a colour that is not a hex colour', () => {
    expect(() =>
      validateStyle(
        {
          ...base(),
          symbol: { ...base().symbol, fillColor: 'url(javascript:1)' },
        },
        attributes,
      ),
    ).toThrow(/colour/);
  });

  it('refuses an attribute the layer does not have', () => {
    const style = {
      ...base(),
      renderer: { type: 'categorized', attribute: 'nope', categories: [] },
    };
    expect(() => validateStyle(style, attributes)).toThrow(/no attribute/);
  });

  it('refuses classes on an attribute that is not a number', () => {
    const style = {
      ...base(),
      renderer: {
        type: 'graduated',
        attribute: 'district',
        method: 'equal',
        classes: [{ min: 0, max: 1, label: 'a', symbol: {} }],
      },
    };
    expect(() => validateStyle(style, attributes)).toThrow(/not a number/);
  });

  it('accepts categories, classes and rules on the attributes the layer has, and reports which a tile must carry', () => {
    const categorized = validateStyle(
      {
        ...base(),
        renderer: {
          type: 'categorized',
          attribute: 'district',
          categories: [
            {
              value: 'Lucknow',
              label: 'Lucknow',
              symbol: { fillColor: '#AA0000' },
            },
          ],
        },
        label: { ...base().label, enabled: true, attribute: 'population' },
      },
      attributes,
    );
    expect(styleAttributes(categorized).sort()).toEqual([
      'district',
      'population',
    ]);
    expect(categorized.renderer).toMatchObject({
      categories: [{ symbol: { fillColor: '#aa0000' } }],
    });

    const rules = validateStyle(
      {
        ...base(),
        renderer: {
          type: 'rules',
          rules: [
            {
              label: 'big',
              match: 'all',
              conditions: [{ attribute: 'population', op: 'gt', value: 500 }],
              symbol: { fillColor: '#00aa00' },
            },
          ],
        },
      },
      attributes,
    );
    expect(styleAttributes(rules)).toEqual(['population']);
  });

  it('refuses a label that is switched on without an attribute', () => {
    expect(() =>
      validateStyle(
        { ...base(), label: { ...base().label, enabled: true } },
        attributes,
      ),
    ).toThrow(/label/);
  });

  it('refuses more categories than the limit', () => {
    const categories = Array.from({ length: 251 }, (_, index) => ({
      value: index,
      label: String(index),
      symbol: {},
    }));
    expect(() =>
      validateStyle(
        {
          ...base(),
          renderer: { type: 'categorized', attribute: 'district', categories },
        },
        attributes,
      ),
    ).toThrow(/at most/);
  });
});

describe('maskStyle', () => {
  const styled = (): LayerStyle => ({
    ...base(),
    renderer: {
      type: 'categorized',
      attribute: 'owner',
      categories: [{ value: 'Ram Lal', label: 'Ram Lal', symbol: {} }],
    },
    label: { ...base().label, enabled: true, attribute: 'owner' },
    extrusion: {
      enabled: true,
      attribute: 'population',
      height: 10,
      factor: 1,
    },
  });

  it('gives the style unchanged when nothing is hidden, or nothing hidden is used', () => {
    const style = styled();
    expect(maskStyle(style, [])).toBe(style);
    expect(maskStyle(style, ['district'])).toEqual(style);
  });

  it('removes every part that reads a hidden attribute, so neither its name nor its values leave', () => {
    const masked = maskStyle(styled(), ['owner', 'population']);
    expect(masked.renderer).toEqual({ type: 'single' });
    expect(masked.label).toMatchObject({ enabled: false, attribute: null });
    expect(masked.extrusion).toMatchObject({ enabled: false, attribute: null });
    expect(JSON.stringify(masked)).not.toMatch(/owner|Ram Lal|population/);
  });

  it('removes rules when any condition reads a hidden attribute, and keeps the rest of the style', () => {
    const rules: LayerStyle = {
      ...base(),
      renderer: {
        type: 'rules',
        rules: [
          {
            label: 'x',
            match: 'all',
            conditions: [{ attribute: 'owner', op: 'eq', value: 'A' }],
            symbol: {},
          },
        ],
      },
    };
    const masked = maskStyle(rules, ['owner']);
    expect(masked.renderer).toEqual({ type: 'single' });
    expect(masked.symbol).toEqual(rules.symbol);
  });
});
