import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { fakeMapEngine, supportDialogs, testBasemap, testLayer } from '../../../shared/map/testing';
import { GIS_API, type GisLayer } from '../../../core/services/gis.service';
import { Styles } from './styles';

describe('Layer styles page', () => {
  async function setup(layers: GisLayer[], open = true) {
    supportDialogs();
    const map = fakeMapEngine();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        map.provider,
        {
          provide: AuthService,
          useValue: {
            can: () => true,
            refresh: () => Promise.resolve(true),
          },
        },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(Styles);
    fixture.detectChanges();
    http.expectOne(`${GIS_API}/layers`).flush(layers);
    http.expectOne(`${GIS_API}/basemaps`).flush([testBasemap()]);
    // The screen waits for both lists and then for the map: give that chain a few turns to finish.
    for (let turn = 0; turn < 3; turn++) {
      await new Promise((resolve) => setTimeout(resolve));
      await fixture.whenStable();
      fixture.detectChanges();
    }
    const el = fixture.nativeElement as HTMLElement;
    if (open && layers.some((layer) => layer.canStyle)) {
      const select = el.querySelector('select')!;
      select.value = String(layers.find((layer) => layer.canStyle)!.id);
      select.dispatchEvent(new Event('change'));
      await fixture.whenStable();
      fixture.detectChanges();
    }
    const button = (text: string) =>
      [...el.querySelectorAll<HTMLButtonElement>('button')].find(
        (b) => b.textContent?.trim() === text,
      );
    return { http, fixture, el, button, map };
  }

  afterEach(() => TestBed.resetTestingModule());

  it('offers only the layers the person may style', async () => {
    const { el } = await setup([
      testLayer(),
      testLayer({ id: 4, name: 'Locked', canStyle: false }),
    ]);
    const options = [...el.querySelectorAll('select option')].map((o) => o.textContent?.trim());
    expect(options).toContain('Villages (Kanpur villages)');
    expect(options.join()).not.toContain('Locked');
    expect(el.textContent).toContain('Fill colour');
  });

  it('opens with no layer chosen', async () => {
    const { el } = await setup([testLayer()], false);
    expect(el.textContent).toContain('Choose a layer to change how it looks.');
    expect(el.textContent).not.toContain('Fill colour');
  });

  it('has the four parts of a style as tabs', async () => {
    const { button } = await setup([testLayer()]);
    for (const tab of ['Symbol', 'Classify', 'Labels', 'Visibility'])
      expect(button(tab)).toBeDefined();
  });

  it('has nothing to save until something is changed', async () => {
    const { button } = await setup([testLayer()]);
    expect(button('Save style')!.disabled).toBe(true);
    expect(button('Discard changes')!.disabled).toBe(true);
  });

  it('says so when there is no layer to style', async () => {
    const { el } = await setup([testLayer({ canStyle: false })]);
    expect(el.textContent).toContain('There is no layer you may style yet.');
  });

  it('gives the map its basemaps for the opened layer', async () => {
    const { map } = await setup([testLayer()]);
    expect(map.calls).toContain('setBasemaps');
  });
});
