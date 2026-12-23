import { BadRequestException } from '@nestjs/common';
import { NodeCdPipe } from './node-cd.pipe.js';

describe('NodeCdPipe', () => {
  const pipe = new NodeCdPipe();

  it('passes a whole number, and a missing value, through', () => {
    expect(pipe.transform('40')).toBe(40);
    expect(pipe.transform('-5')).toBe(-5);
    expect(pipe.transform(undefined)).toBeUndefined();
  });

  it.each(['abc', '', '1.5', '99999999999', '2147483648', '1e3', ' 4'])(
    'refuses %j, which the database could not hold or would misread',
    (value) => {
      expect(() => pipe.transform(value)).toThrow(BadRequestException);
    },
  );

  it('accepts the largest code the database holds', () => {
    expect(pipe.transform('2147483647')).toBe(2147483647);
  });
});
