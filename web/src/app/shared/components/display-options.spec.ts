import { TestBed } from '@angular/core/testing';
import { lang, setLang } from '../../core/i18n';
import { setTextSize, textSize } from '../../core/text-size';
import { highContrast, setHighContrast, setTheme, theme } from '../../core/theme';
import { DisplayOptions } from './display-options';

describe('DisplayOptions', () => {
  function setup() {
    const fixture = TestBed.createComponent(DisplayOptions);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const button = (selector: string) => host.querySelector<HTMLButtonElement>(selector)!;
    const click = (selector: string) => {
      button(selector).click();
      fixture.detectChanges();
    };
    return { button, click };
  }

  beforeEach(() => {
    setLang('en');
    setTheme('light');
    setTextSize('md');
  });

  afterEach(() => {
    setHighContrast(false);
    setLang('en');
    setTheme('light');
    setTextSize('md');
  });

  it('offers the other language, and switches to it', () => {
    const { button, click } = setup();
    expect(button('[data-option=lang]').textContent?.trim()).toBe('हिंदी');
    click('[data-option=lang]');
    expect(lang()).toBe('hi');
    expect(button('[data-option=lang]').textContent?.trim()).toBe('English');
    click('[data-option=lang]');
    expect(lang()).toBe('en');
  });

  it('switches between the light and the dark theme, and says which one the button leads to', () => {
    const { button, click } = setup();
    expect(button('[data-option=theme]').getAttribute('aria-label')).toBe('Switch to dark theme');
    click('[data-option=theme]');
    expect(theme()).toBe('dark');
    expect(button('[data-option=theme]').getAttribute('aria-label')).toBe('Switch to light theme');
  });

  it('changes the text size and marks the size in use', () => {
    const { button, click } = setup();
    expect(button('[data-size=md]').getAttribute('aria-pressed')).toBe('true');
    click('[data-size=lg]');
    expect(textSize()).toBe('lg');
    expect(button('[data-size=lg]').getAttribute('aria-pressed')).toBe('true');
    expect(button('[data-size=md]').getAttribute('aria-pressed')).toBe('false');
    click('[data-size=sm]');
    expect(textSize()).toBe('sm');
  });

  it('turns high contrast on and off and shows it as pressed', () => {
    const { button, click } = setup();
    expect(button('[data-option=contrast]').getAttribute('aria-pressed')).toBe('false');
    click('[data-option=contrast]');
    expect(highContrast()).toBe(true);
    expect(button('[data-option=contrast]').getAttribute('aria-pressed')).toBe('true');
    click('[data-option=contrast]');
    expect(highContrast()).toBe(false);
  });
});
