import { describe, expect, it } from 'vitest';
import { adjustAttribute } from './survey-attributes.js';

const base = {
  name: 'Category',
  type: 'string' as const,
  count: 10,
  distinct: 2,
  top: [
    { value: 'A', count: 6 },
    { value: 'B', count: 4 },
  ],
};

describe('adjustAttribute', () => {
  it('moves counts from the old value to the new one', () => {
    const result = adjustAttribute('Category', base, base.top, [
      { key: 'Category', old: 'A', new: 'C', n: 2 },
    ]);
    expect(result).toMatchObject({
      count: 10,
      distinct: 3,
      top: [
        { value: 'A', count: 4 },
        { value: 'B', count: 4 },
        { value: 'C', count: 2 },
      ],
    });
  });

  it('drops a value nobody has any more', () => {
    const result = adjustAttribute('Category', base, base.top, [
      { key: 'Category', old: 'B', new: 'A', n: 4 },
    ]);
    expect(result.distinct).toBe(1);
    expect(result.top).toEqual([{ value: 'A', count: 10 }]);
  });

  it('counts a value a plot had none for, and a value removed', () => {
    expect(
      adjustAttribute('Category', base, base.top, [
        { key: 'Category', old: null, new: 'A', n: 1 },
      ]).count,
    ).toBe(11);
    expect(
      adjustAttribute('Category', base, base.top, [
        { key: 'Category', old: 'A', new: null, n: 1 },
      ]).count,
    ).toBe(9);
  });

  it('gives the range of a number from every counted value', () => {
    const area = {
      name: 'Area',
      type: 'number' as const,
      count: 3,
      distinct: 3,
      min: 1,
      max: 3,
      top: [],
    };
    const counted = [
      { value: 1, count: 1 },
      { value: 2, count: 1 },
      { value: 3, count: 1 },
    ];
    expect(
      adjustAttribute('Area', area, counted, [
        { key: 'Area', old: 3, new: 9, n: 1 },
      ]),
    ).toMatchObject({ min: 1, max: 9 });
    expect(
      adjustAttribute('Area', area, counted, [
        { key: 'Area', old: 1, new: 2, n: 1 },
      ]),
    ).toMatchObject({ min: 2, max: 3 });
  });

  it('only widens the range when the import did not count every value', () => {
    const area = {
      name: 'Area',
      type: 'number' as const,
      count: 5000,
      distinct: 5000,
      min: 1,
      max: 99,
      top: [],
    };
    expect(
      adjustAttribute('Area', area, null, [
        { key: 'Area', old: 99, new: 120, n: 1 },
      ]),
    ).toMatchObject({ min: 1, max: 120, distinct: 5000 });
  });

  it('makes an attribute the survey added', () => {
    const result = adjustAttribute('notes', undefined, null, [
      { key: 'notes', old: null, new: 'ok', n: 3 },
    ]);
    expect(result).toEqual({
      name: 'notes',
      type: 'string',
      count: 3,
      distinct: 1,
      top: [{ value: 'ok', count: 3 }],
    });
  });
});
