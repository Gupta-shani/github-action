import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { lang, setLang } from '../../../core/i18n';
import { setTheme, theme } from '../../../core/theme';
import { AuthStage } from './auth-stage';

describe('AuthStage', () => {
  const create = (variant: 'login' | 'forgot' = 'login') => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(AuthStage);
    fixture.componentRef.setInput('variant', variant);
    fixture.detectChanges();
    return { fixture, page: fixture.nativeElement as HTMLElement };
  };

  afterEach(() => {
    setTheme('light');
    setLang('en');
  });

  it("shows the portal's name, the headline and the three features", () => {
    const { page } = create();
    expect(page.querySelector('.brand')!.textContent).toContain('GIS Portal');
    expect(page.querySelector('h1')!.textContent).toContain('GIS File Viewing');
    expect(page.querySelectorAll('.feat').length).toBe(3);
  });

  it('starts with the full animation and waits for the photo before it shows', () => {
    const { page } = create();
    const fit = page.querySelector('.fit')!;
    expect(fit.classList.contains('lite')).toBe(false);
    // the photo has not loaded in the test browser, so the moving layers are still held back
    expect(fit.classList.contains('ready')).toBe(false);
  });

  for (const variant of ['login', 'forgot'] as const) {
    it(`animates the ${variant} page: river canvases, 10 pulses, 3 halos, 2 orbs`, () => {
      const { page } = create(variant);
      // the water is drawn on two canvases (river-painter.ts): ripples blended as overlay, glints and foam as screen
      expect(page.querySelectorAll('canvas.water').length).toBe(2);
      expect(page.querySelector('canvas.water.overlay')).not.toBeNull();
      expect(page.querySelector('canvas.water.screen')).not.toBeNull();
      // 4 on the photo + 4 mirrored right of the card + 2 on the card's pin and logo
      expect(page.querySelectorAll('.gs-ping').length).toBe(10);
      expect(page.querySelectorAll('.lg-halo').length).toBe(3);
      expect(page.querySelectorAll('.lg-orb').length).toBe(2);
      expect(page.querySelector('.mini-river')).not.toBeNull();
    });
  }

  it('covers the window with the photo while the design only fits', () => {
    const { page } = create();
    const bg = page.querySelector<HTMLElement>('.layer.bg')!;
    const cover = Math.max(innerWidth / 1672, innerHeight / 941);
    expect(bg.style.transform).toBe(`scale(${cover})`);
  });

  it('switches the theme and the language', () => {
    const { fixture, page } = create();
    page.querySelector<HTMLButtonElement>('[data-option=theme]')!.click();
    expect(theme()).toBe('dark');
    page.querySelector<HTMLButtonElement>('[data-option=language]')!.click();
    expect(lang()).toBe('hi');
    fixture.detectChanges();
    expect(page.querySelector('.lang-name')!.textContent).toContain('हिंदी');
  });

  it('fits the whole stage in the window, centred, without scrolling', () => {
    const { page } = create();
    const stage = page.querySelector<HTMLElement>('.stage')!;
    const compact = innerWidth < 1000;
    const scale = Math.min(innerWidth / (compact ? 552 : 1672), innerHeight / 941);
    expect(stage.style.transform).toBe(`scale(${scale})`);
  });
});
