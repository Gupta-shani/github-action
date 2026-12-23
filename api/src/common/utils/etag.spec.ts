import { describe, expect, it } from 'vitest';
import { etagMatches, etagOf } from './etag.js';

describe('etagMatches', () => {
  const etag = '"abc"';
  it('matches the tag, its weak form, a list holding it, and *', () => {
    for (const header of ['"abc"', 'W/"abc"', '"x", W/"abc"', '"x","abc"', '*'])
      expect(etagMatches(header, etag)).toBe(true);
  });
  it('does not match another tag, an empty header or none', () => {
    for (const header of ['"abcd"', '"x", "y"', '', undefined])
      expect(etagMatches(header, etag)).toBe(false);
  });
});

describe('etagOf', () => {
  it('is a quoted tag that depends only on the content', () => {
    expect(etagOf('a')).toMatch(/^"[\w-]{27}"$/);
    expect(etagOf('a')).toBe(etagOf('a'));
    expect(etagOf('a')).not.toBe(etagOf('b'));
  });
});
