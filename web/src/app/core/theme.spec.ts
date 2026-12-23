import { COOKIE, clearCookie, readCookie } from './cookie';
import { highContrast, setHighContrast, setTheme, theme } from './theme';

describe('theme', () => {
  afterEach(() => {
    setTheme('light');
    clearCookie(COOKIE.theme);
  });

  it('puts the chosen theme on the page and remembers it in this browser', () => {
    setTheme('dark');
    expect(theme()).toBe('dark');
    expect(document.documentElement.dataset['theme']).toBe('dark');
    expect(readCookie(COOKIE.theme)).toBe('dark');
    setTheme('light');
    expect(document.documentElement.dataset['theme']).toBe('light');
    expect(readCookie(COOKIE.theme)).toBe('light');
  });

  it('turns high contrast on over the theme and off again, and remembers it', () => {
    setHighContrast(true);
    expect(highContrast()).toBe(true);
    expect(document.documentElement.dataset['contrast']).toBe('high');
    expect(readCookie(COOKIE.contrast)).toBe('high');
    setHighContrast(false);
    expect(document.documentElement.dataset['contrast']).toBeUndefined();
    expect(readCookie(COOKIE.contrast)).toBe('normal');
    clearCookie(COOKIE.contrast);
  });
});
