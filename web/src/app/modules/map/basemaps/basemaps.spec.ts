import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, vi } from 'vitest';
import { fakeMapEngine, supportDialogs, testBasemap } from '../../../shared/map/testing';
import { GIS_API } from '../../../core/services/gis.service';
import { Basemaps, categoryFor, codeFor } from './basemaps';

const STREETS = testBasemap();
const SATELLITE = testBasemap({
  id: 2,
  code: 'esri_imagery',
  name: 'Satellite',
  category: 'SATELLITE',
  isDefault: false,
  sortOrder: 20,
});

describe('Basemaps page', () => {
  async function setup() {
    supportDialogs();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), fakeMapEngine().provider],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(Basemaps);
    fixture.detectChanges();
    http
      .expectOne((r) => r.url === `${GIS_API}/basemaps/all`)
      .flush({ rows: [STREETS, SATELLITE], total: 2 });
    http
      .expectOne(`${GIS_API}/basemaps/taken`)
      .flush({ codes: [STREETS.code, SATELLITE.code], maxOrder: Math.max(STREETS.sortOrder, SATELLITE.sortOrder) });
    // The list and the codes in use arrive together: a turn of the event loop lets both land before the page is checked.
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve));
      await fixture.whenStable();
      fixture.detectChanges();
    };
    await settle();
    const el = fixture.nativeElement as HTMLElement;
    const row = (name: string) =>
      [...el.querySelectorAll('tbody tr')].find((tr) => tr.textContent?.includes(name))!;
    const press = (scope: Element, text: string) =>
      [...scope.querySelectorAll<HTMLButtonElement>('button')]
        .find((button) => button.textContent?.trim() === text)!
        .click();
    return { http, fixture, el, row, press, settle };
  }

  it('lists the basemaps in their order, with kind and group in words', async () => {
    const { el, row } = await setup();
    expect(el.querySelectorAll('tbody tr').length).toBe(2);
    expect(row('Satellite').textContent).toContain('esri_imagery · Satellite');
    expect(row('Streets').textContent).toContain('Map tiles (XYZ / WMTS)');
  });

  it('protects the default basemap: it cannot be switched off or deleted', async () => {
    const { row } = await setup();
    const labels = (name: string) =>
      [...row(name).querySelectorAll('button')]
        .map((button) => button.textContent?.trim() || button.getAttribute('aria-label'))
        .filter(Boolean);
    expect(labels('Streets')).toEqual(['Edit']);
    // Make default and Delete sit in the row's "more actions" menu.
    expect(labels('Satellite')).toEqual([
      'Edit',
      'Switch off',
      'More actions for Satellite',
      'Make default',
      'Delete',
    ]);
  });

  it('colours the switch: red Switch off for a basemap that is on, green Switch on for one that is off', async () => {
    const { http, row, press, settle } = await setup();
    const button = (name: string, text: string) =>
      [...row(name).querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
    expect(button('Satellite', 'Switch off').classList).toContain('btn-sm-danger');
    expect(button('Satellite', 'Switch off').classList).not.toContain('btn-sm-good');
    press(row('Satellite'), 'Switch off');
    http.expectOne({ method: 'PUT', url: `${GIS_API}/basemaps/2` }).flush({ id: 2 });
    await settle();
    http.expectOne((r) => r.url === `${GIS_API}/basemaps/all`).flush({ rows: [STREETS, { ...SATELLITE, isActive: false }], total: 2 });
    http.match(`${GIS_API}/basemaps/taken`).forEach((r) => r.flush({ codes: [STREETS.code, SATELLITE.code], maxOrder: 20 }));
    await settle();
    expect(button('Satellite', 'Switch on').classList).toContain('btn-sm-good');
    expect(button('Satellite', 'Switch on').classList).not.toContain('btn-sm-danger');
  });

  it('switches a basemap off by saving it again with the change', async () => {
    const { http, row, press } = await setup();
    press(row('Satellite'), 'Switch off');
    const request = http.expectOne({ method: 'PUT', url: `${GIS_API}/basemaps/2` });
    expect(request.request.body).toMatchObject({ code: 'esri_imagery', isActive: false });
    request.flush({ id: 2 });
  });

  it('deletes only after the question is confirmed, then reloads the list', async () => {
    const { http, fixture, el, row, press, settle } = await setup();
    press(row('Satellite'), 'Delete');
    fixture.detectChanges();
    http.expectNone({ method: 'DELETE', url: `${GIS_API}/basemaps/2` });
    press(el.querySelector('dialog[open]')!, 'Remove');
    http.expectOne({ method: 'DELETE', url: `${GIS_API}/basemaps/2` }).flush(null);
    await settle();
    http.expectOne((r) => r.url === `${GIS_API}/basemaps/all`).flush({ rows: [STREETS], total: 1 });
    http.expectOne(`${GIS_API}/basemaps/taken`).flush({ codes: [STREETS.code], maxOrder: STREETS.sortOrder });
  });

  it('puts a new basemap in the satellite group when its name or address says imagery, else streets', () => {
    expect(categoryFor('Naini drone 2026', 'https://t.example/{z}/{x}/{y}.png')).toBe('SATELLITE');
    expect(categoryFor('Esri', 'https://x/World_Imagery/MapServer/tile/{z}/{y}/{x}')).toBe(
      'SATELLITE',
    );
    expect(categoryFor('Orthophoto Phaphamau', 'https://t.example/{z}/{x}/{y}.jpg')).toBe(
      'SATELLITE',
    );
    expect(categoryFor('Streets', 'https://tile.openstreetmap.org/{z}/{x}/{y}.png')).toBe('STREET');
  });

  it('makes the code of a new basemap from its name, never one already taken', () => {
    expect(codeFor('State imagery', [])).toBe('state_imagery');
    expect(codeFor('  Drone 2026 (Naini) ', [])).toBe('drone_2026_naini');
    expect(codeFor('State imagery', ['state_imagery', 'state_imagery_2'])).toBe('state_imagery_3');
    expect(codeFor('2026 drone', [])).toBe('map_2026_drone');
    expect(codeFor('ड्रोन चित्र', [])).toBe('map_basemap');
    expect(codeFor('ड्रोन चित्र', ['map_basemap'])).toBe('map_basemap_2');
  });

  it('asks no kind of service, code or tile size: a new basemap is always map tiles', async () => {
    const { fixture, el, press } = await setup();
    press(el, 'Add a basemap');
    fixture.detectChanges();
    const dialog = el.querySelector('dialog[open]')!;
    expect(dialog.querySelector('#bm-kind')).toBeNull();
    expect(dialog.querySelector('#bm-code')).toBeNull();
    expect(dialog.querySelector('#bm-tile')).toBeNull();
    expect(dialog.querySelector('#bm-category')).toBeNull();
    expect(dialog.textContent).not.toContain('Kind of service');
    expect(dialog.textContent).toContain('The address has {z}, {x} and {y}');
  });

  it('refuses an address that is not https before anything is sent', async () => {
    const { http, fixture, el, press } = await setup();
    press(el, 'Add a basemap');
    fixture.detectChanges();
    const dialog = el.querySelector('dialog[open]')!;
    dialog.querySelector('form')!.dispatchEvent(new Event('submit'));
    fixture.detectChanges();
    expect(dialog.textContent).toContain('The address must start with https://');
    http.expectNone({ method: 'POST', url: `${GIS_API}/basemaps` });
  });

  describe('trying the address before saving, and finding how deep it has pictures', () => {
    /**
     * A fake tile service: real pictures down to zoom `deepest`, deeper the same "no data" picture (as Esri sends);
     * `null` = nothing reachable, `'page'` = a web page instead of pictures.
     */
    const service = (deepest: number | null | 'page') => {
      vi.stubGlobal(
        'fetch',
        vi.fn((url: string) => {
          if (deepest === null) return Promise.reject(new TypeError('Failed to fetch'));
          if (deepest === 'page')
            return Promise.resolve(
              new Response('<html>login</html>', { headers: { 'content-type': 'text/html' } }),
            );
          const z = Number(new URL(url).pathname.split('/')[1]);
          return Promise.resolve(
            new Response(z <= deepest ? `picture at ${z}` : 'no data', {
              headers: { 'content-type': 'image/png' },
            }),
          );
        }),
      );
      vi.stubGlobal(
        'createImageBitmap',
        vi.fn(() =>
          deepest === 'page'
            ? Promise.reject(new Error('bad'))
            : Promise.resolve({ width: 512, close: () => undefined }),
        ),
      );
    };
    afterEach(() => vi.unstubAllGlobals());

    async function fillNew() {
      const page = await setup();
      page.press(page.el, 'Add a basemap');
      page.fixture.detectChanges();
      const dialog = page.el.querySelector('dialog[open]')!;
      const type = (id: string, value: string) => {
        const input = dialog.querySelector<HTMLInputElement>(`#${id}`)!;
        input.value = value;
        input.dispatchEvent(new Event('input'));
      };
      type('bm-url', 'https://tiles.example.in/{z}/{x}/{y}.png');
      type('bm-name', 'State imagery');
      type('bm-attribution', '© State GIS');
      page.fixture.detectChanges();
      const submit = async () => {
        dialog.querySelector('form')!.dispatchEvent(new Event('submit'));
        await new Promise((done) => setTimeout(done));
        await page.settle();
      };
      return { ...page, dialog, submit };
    }

    it('asks no deepest zoom', async () => {
      const { dialog } = await fillNew();
      expect(dialog.querySelector('#bm-zoom')).toBeNull();
      expect(dialog.textContent).not.toContain('Deepest zoom');
    });

    it('saves nothing when the service cannot be reached, and says why', async () => {
      service(null);
      const { http, dialog, submit } = await fillNew();
      await submit();
      // Every zoom of the middle of the trial map (the test map is at 0,0), at once.
      expect(vi.mocked(fetch).mock.calls.map((call) => call[0])).toContain(
        'https://tiles.example.in/0/0/0.png',
      );
      expect(vi.mocked(fetch).mock.calls.length).toBe(24);
      expect(dialog.querySelector('[role=alert]')!.textContent).toContain(
        'The address could not be reached from this page',
      );
      http.expectNone({ method: 'POST', url: `${GIS_API}/basemaps` });
    });

    it('saves nothing when the service answers with something that is not a picture', async () => {
      service('page');
      const { http, dialog, submit } = await fillNew();
      await submit();
      expect(dialog.querySelector('[role=alert]')!.textContent).toContain(
        'sent no map picture for the middle of the trial map at any zoom (it answered text/html)',
      );
      http.expectNone({ method: 'POST', url: `${GIS_API}/basemaps` });
    });

    it('saves with the deepest zoom that has real pictures, its tile size, and a code and group made from the name', async () => {
      service(21);
      const { http, submit } = await fillNew();
      await submit();
      const request = http.expectOne({ method: 'POST', url: `${GIS_API}/basemaps` });
      expect(request.request.body).toMatchObject({
        kind: 'XYZ',
        code: 'state_imagery',
        category: 'SATELLITE',
        tileSize: 512,
        maxZoom: 21,
        url: 'https://tiles.example.in/{z}/{x}/{y}.png',
      });
    });

    it('finds the depth again on every save from the form, so a wrong saved one is corrected', async () => {
      service(17);
      const { http, fixture, el, row, press, settle } = await setup();
      press(row('Satellite'), 'Edit');
      fixture.detectChanges();
      const dialog = el.querySelector('dialog[open]')!;
      dialog.querySelector('form')!.dispatchEvent(new Event('submit'));
      await new Promise((done) => setTimeout(done));
      await settle();
      const request = http.expectOne({ method: 'PUT', url: `${GIS_API}/basemaps/2` });
      expect(request.request.body).toMatchObject({ code: 'esri_imagery', maxZoom: 17 });
    });
  });
});
