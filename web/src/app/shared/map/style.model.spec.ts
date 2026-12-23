import { type LayerStyle, formatNumber, rampColors, styleAttributes } from './style.model';
import { testStyle } from './testing';

describe('styleAttributes', () => {
  it('needs no attribute for a plain style', () => {
    expect(styleAttributes(testStyle())).toEqual([]);
  });

  it('lists every attribute the style reads, once each and sorted', () => {
    const style: LayerStyle = {
      ...testStyle(),
      label: { ...testStyle().label, enabled: true, attribute: 'NAME' },
      extrusion: { enabled: true, attribute: 'HEIGHT', height: 10, factor: 1 },
    };
    expect(styleAttributes(style)).toEqual(['HEIGHT', 'NAME']);
  });

  it('ignores the attribute of labels that are switched off', () => {
    const style: LayerStyle = {
      ...testStyle(),
      label: { ...testStyle().label, enabled: false, attribute: 'NAME' },
    };
    expect(styleAttributes(style)).toEqual([]);
  });
});

describe('rampColors', () => {
  const ramp: [string, string, string] = ['#000000', '#808080', '#ffffff'];

  it('runs from the first colour through the middle one to the last', () => {
    expect(rampColors(ramp, 3)).toEqual(['#000000', '#808080', '#ffffff']);
  });

  it('gives a single class the middle colour', () => {
    expect(rampColors(ramp, 1)).toEqual(['#808080']);
  });

  it('gives as many colours as classes', () => {
    expect(rampColors(ramp, 7).length).toBe(7);
  });
});

describe('formatNumber', () => {
  it('groups thousands the Indian way and drops noise digits', () => {
    expect(formatNumber(1234567)).toBe('12,34,567');
    expect(formatNumber(123.456)).toBe('123');
    expect(formatNumber(12.3456)).toBe('12.35');
    expect(formatNumber(0.123456)).toBe('0.1235');
  });
});
