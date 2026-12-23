import { newUuid } from './uuid';

describe('newUuid', () => {
  it('makes a different version 4 UUID each time', () => {
    const one = newUuid();
    expect(one).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(newUuid()).not.toBe(one);
  });
});
