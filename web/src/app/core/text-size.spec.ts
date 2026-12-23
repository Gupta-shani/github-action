import { COOKIE, clearCookie, readCookie } from './cookie';
import { setTextSize, textSize } from './text-size';

describe('text size', () => {
  afterEach(() => {
    setTextSize('md');
    clearCookie(COOKIE.textSize);
  });

  it('puts the chosen size on the page and remembers it in this browser', () => {
    setTextSize('lg');
    expect(textSize()).toBe('lg');
    expect(document.documentElement.dataset['size']).toBe('lg');
    expect(readCookie(COOKIE.textSize)).toBe('lg');
    setTextSize('sm');
    expect(document.documentElement.dataset['size']).toBe('sm');
  });

  it('leaves no size on the page for the normal size', () => {
    setTextSize('lg');
    setTextSize('md');
    expect(textSize()).toBe('md');
    expect(document.documentElement.dataset['size']).toBeUndefined();
    expect(readCookie(COOKIE.textSize)).toBe('md');
  });
});
