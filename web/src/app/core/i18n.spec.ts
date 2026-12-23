import { COOKIE, readCookie } from './cookie';
import { HI } from './hi';
import { lang, setLang, t } from './i18n';

describe('i18n', () => {
  afterEach(() => setLang('en'));

  it('shows the English text until Hindi is chosen, and remembers the choice', () => {
    expect(t('Sign in')).toBe('Sign in');
    setLang('hi');
    expect(lang()).toBe('hi');
    expect(t('Sign in')).toBe(HI['Sign in']);
    expect(document.documentElement.lang).toBe('hi');
    expect(readCookie(COOKIE.lang)).toBe('hi');
  });

  it('puts the values in their places, which Hindi orders differently', () => {
    expect(t('{0} of {1}', 2, 9)).toBe('2 of 9');
    setLang('hi');
    expect(t('{0} of {1}', 2, 9)).toBe('9 में से 2');
  });

  it('leaves text it does not know as it came', () => {
    setLang('hi');
    expect(t.any('Ravi Kumar')).toBe('Ravi Kumar');
    expect(t.any('Field not found')).toBe(HI['Field not found']);
    expect(t.any(null)).toBe('');
  });

  it('knows a long API message that carries values, and puts the values in the Hindi', () => {
    const key =
      'The plots to merge must touch each other: plot {0} does not touch plot {1}. Click it again to take it out';
    setLang('hi');
    expect(t.any(key.replace('{0}', '3380').replace('{1}', '489'))).toBe(
      HI[key].replace('{0}', '3380').replace('{1}', '489'),
    );
  });

  it('does not take a short text with a value for a label of the person', () => {
    setLang('hi');
    expect(t.any('Field Area')).toBe('Field Area');
  });

  it('keeps every placeholder of the English text in its Hindi', () => {
    const broken = Object.entries(HI).filter(
      ([english, hindi]) =>
        (english.match(/\{\d\}/g) ?? []).sort().join() !==
        (hindi.match(/\{\d\}/g) ?? []).sort().join(),
    );
    expect(broken).toEqual([]);
  });
});
