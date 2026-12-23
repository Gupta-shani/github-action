import { initials } from './initials';

describe('initials', () => {
  it('takes the first letter of the first two words, in capitals', () => {
    expect(initials('Shani Gupta')).toBe('SG');
    expect(initials('  talib   salmani khan ')).toBe('TS');
    expect(initials('arun')).toBe('A');
    expect(initials('')).toBe('');
  });
});
