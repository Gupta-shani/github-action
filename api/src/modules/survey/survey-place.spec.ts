import { describe, expect, it } from 'vitest';
import { changedPlotNo, formTypeOf, plotNumber } from './survey-place.js';

describe('plot numbers', () => {
  it('keeps a number of 1 to 40 characters, trimmed, and drops anything else', () => {
    expect(plotNumber(' 45 ')).toBe('45');
    expect(plotNumber(46)).toBe('46');
    expect(plotNumber('   ')).toBeNull();
    expect(plotNumber('x'.repeat(41))).toBeNull();
    expect(plotNumber(null)).toBeNull();
  });

  it('reads the new number from a changed Plot_No field, in any case', () => {
    const change = (property: string, value: unknown, changed = true) => ({
      f: { property, new: value, changed },
    });
    expect(changedPlotNo(change('Plot_No', '45A'))).toBe('45A');
    expect(changedPlotNo(change('PLOTNO', 7))).toBe('7');
    expect(changedPlotNo(change('Plot_No', '45A', false))).toBeNull();
    expect(changedPlotNo(change('Owner', 'Ram'))).toBeNull();
  });
});

describe('formTypeOf', () => {
  it('surveys a village (negative place) with the village form, a scheme with the scheme form', () => {
    expect(formTypeOf(-36)).toBe('VILLAGE');
    expect(formTypeOf(1204)).toBe('SCHEME');
  });
});
