import { describe, expect, it } from 'vitest';
import { maskMobile, normalizeMobile } from './mobile.js';

describe('normalizeMobile', () => {
  it.each([
    ['9876543210', '9876543210'],
    ['+91 98765 43210', '9876543210'],
    ['919876543210', '9876543210'],
    ['98765-43210', '9876543210'],
  ])('reads %s as %s', (stored, expected) => {
    expect(normalizeMobile(stored)).toBe(expected);
  });

  it.each([null, '', '12345', '5876543210', '98765432101', '+1 202 555 0143'])(
    'rejects %s',
    (stored) => {
      expect(normalizeMobile(stored)).toBeNull();
    },
  );

  it('masks all but the last four digits', () => {
    expect(maskMobile('9876543210')).toBe('XXXXXX3210');
  });
});
