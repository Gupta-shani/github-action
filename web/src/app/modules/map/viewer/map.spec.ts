import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { COOKIE, clearCookie } from '../../../core/cookie';
import { AuthService } from '../../../core/services/auth.service';
import { fakeMapEngine, testBasemap, testDataset, testLayer } from '../../../shared/map/testing';
import { GIS_API, type GisLayer } from '../../../core/services/gis.service';
import { MapPage } from './map';

describe('Map page', () => {
  const realMatchMedia = window.matchMedia;

  // Spec files share one window: a fake left behind breaks the files that run after this one.
  afterEach(() => {
    window.matchMedia = realMatchMedia;
  });

  async function setup(layers: GisLayer[] | 'fail', query: Record<string, string> = {}) {
    window.matchMedia ??= ((query: string) => ({
      matches: true,
      media: query,
    })) as typeof window.matchMedia;
    clearCookie(COOKIE.mapState);
    const map = fakeMapEngine();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap(query) } },
        },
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
    const fixture = TestBed.createComponent(MapPage);
    fixture.detectChanges();
    const request = http.expectOne(`${GIS_API}/layers`);
    if (layers === 'fail') {
      request.flush(
        { message: 'The map tile service is not available' },
        { status: 503, statusText: 'Unavailable' },
      );
    } else {
      request.flush(layers);
    }
    http.expectOne(`${GIS_API}/basemaps`).flush([testBasemap()]);
    http.expectOne('/api/v1/survey/form/colours').flush({
      approvedColour: '#16a34a',
      waitingColour: '#f59e0b',
      updatedAt: '',
      updatedBy: null,
    });
    // The screen waits for both lists and then for the map: give that chain a few turns to finish.
    for (let turn = 0; turn < 3; turn++) {
      await new Promise((resolve) => setTimeout(resolve));
      await fixture.whenStable();
      fixture.detectChanges();
    }
    return { fixture, el: fixture.nativeElement as HTMLElement, map, http };
  }

  afterEach(() => TestBed.resetTestingModule());

  it('asks for a scheme first, then shows only the search, with no layer list', async () => {
    const { fixture, el, http } = await setup([
      testLayer(),
      testLayer({ id: 4, name: 'Roads', geometryType: 'LINE', featureCount: 300 }),
    ]);
    http.expectOne(`${GIS_API}/datasets`).flush([testDataset()]);
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    const panel = () => el.querySelector('[aria-label="Layers"]')!.textContent!;
    expect(panel()).toContain('Choose a zone and a scheme');
    const scheme = el.querySelector('#map-scheme') as HTMLSelectElement;
    scheme.value = '10';
    scheme.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(panel()).not.toContain('Choose a zone and a scheme');
    expect(el.querySelector('#layer-search')).not.toBeNull();
    expect(el.querySelector('#village-panel')).toBeNull();
    expect(el.querySelector('#layer-3')).toBeNull();
    expect(panel()).not.toContain('Roads');
  });

  it('marks surveyed plots of each shown layer from its survey list, once, without new tiles', async () => {
    const { fixture, el, http, map } = await setup([testLayer()]);
    http.expectOne(`${GIS_API}/datasets`).flush([testDataset()]);
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    http.expectNone(`${GIS_API}/layers/3/survey-status`);
    const scheme = el.querySelector('#map-scheme') as HTMLSelectElement;
    scheme.value = '10';
    scheme.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    http.expectOne(`${GIS_API}/layers/3/survey-status`).flush({ approved: [9], waiting: [11] });
    await new Promise((resolve) => setTimeout(resolve));
    expect(map.calls).toContain('setSurveyed');
    scheme.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    http.expectNone(`${GIS_API}/layers/3/survey-status`);
  });

  it('takes a style changed elsewhere when the tab is looked at again, and redraws nothing when unchanged', async () => {
    const layer = testLayer();
    const { http, map } = await setup([layer]);
    http.expectOne(`${GIS_API}/datasets`).flush([testDataset()]);
    const drawn = () => map.calls.filter((call) => call === 'setLayers').length;
    const lookAgain = async (answer: GisLayer[]) => {
      document.dispatchEvent(new Event('visibilitychange'));
      http.expectOne(`${GIS_API}/layers`).flush(answer);
      await new Promise((resolve) => setTimeout(resolve));
    };
    const before = drawn();
    await lookAgain([testLayer()]);
    expect(drawn()).toBe(before);
    const labelled = {
      ...layer.style,
      label: { ...layer.style.label, enabled: true, attribute: 'Plot_No' },
    };
    await lookAgain([testLayer({ style: labelled })]);
    expect(drawn()).toBe(before + 1);
  });

  it('drops a layer deleted elsewhere and adds a new one at the bottom, shown in the chosen scheme', async () => {
    const { fixture, el, http } = await setup([testLayer(), testLayer({ id: 4, name: 'Roads' })]);
    http.expectOne(`${GIS_API}/datasets`).flush([testDataset()]);
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    const scheme = el.querySelector('#map-scheme') as HTMLSelectElement;
    scheme.value = '10';
    scheme.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    http
      .match((request) => request.url.endsWith('/survey-status'))
      .forEach((request) => request.flush({ approved: [], waiting: [] }));
    document.dispatchEvent(new Event('visibilitychange'));
    http.expectOne(`${GIS_API}/layers`).flush([testLayer(), testLayer({ id: 6, name: 'Wells' })]);
    await new Promise((resolve) => setTimeout(resolve));
    http.expectOne(`${GIS_API}/datasets`).flush([testDataset()]);
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    const page = fixture.componentInstance as unknown as {
      views(): { layer: GisLayer; visible: boolean }[];
    };
    expect(page.views().map((view) => [view.layer.id, view.visible])).toEqual([
      [3, true],
      [6, true],
    ]);
  });

  it('moves a layer past its neighbour in the list shown, not past a hidden layer of another scheme', async () => {
    const { fixture, el, http } = await setup([
      testLayer(),
      testLayer({ id: 4, datasetId: 2, name: 'Roads' }),
      testLayer({ id: 5, name: 'Wells' }),
    ]);
    http
      .expectOne(`${GIS_API}/datasets`)
      .flush([testDataset(), testDataset({ id: 2, nodeCd: 11, nodeName: 'Other' })]);
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    const scheme = el.querySelector('#map-scheme') as HTMLSelectElement;
    scheme.value = '10';
    scheme.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    http
      .match((request) => request.url.endsWith('/survey-status'))
      .forEach((request) => request.flush({ approved: [], waiting: [] }));
    // The layer list is hidden for now: its ▼ button calls move().
    const page = fixture.componentInstance as unknown as {
      views(): { layer: GisLayer }[];
      move(id: number, direction: 1 | -1): void;
    };
    page.move(3, -1);
    expect(page.views().map((view) => view.layer.id)).toEqual([5, 4, 3]);
  });

  it('suggests matching features as the person types, once typing pauses, keeping only the latest answer', async () => {
    const { fixture, el, http } = await setup([testLayer()]);
    http.expectOne(`${GIS_API}/datasets`).flush([testDataset()]);
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    const scheme = el.querySelector('#map-scheme') as HTMLSelectElement;
    scheme.value = '10';
    scheme.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    http.expectOne(`${GIS_API}/layers/3/survey-status`).flush({ approved: [], waiting: [] });
    const search = el.querySelector('#layer-search') as HTMLInputElement;
    const type = (text: string) => {
      search.value = text;
      search.dispatchEvent(new Event('input'));
    };
    const pause = () => new Promise((resolve) => setTimeout(resolve, 350));
    const searchFor = (text: string) =>
      http.expectOne(
        (req) => req.url === `${GIS_API}/layers/3/features` && req.params.get('search') === text,
      );

    type('1');
    await pause();
    http.expectNone((req) => req.url === `${GIS_API}/layers/3/features`);

    type('12');
    await pause();
    const stale = searchFor('12');
    type('125');
    await pause();
    searchFor('125').flush({ total: 1, rows: [{ id: 9, properties: { Plot_No: '125' } }] });
    stale.flush({ total: 1, rows: [{ id: 8, properties: { Plot_No: '12' } }] });
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    const list = el.querySelector('[aria-label="Layers"]')!.textContent!;
    expect(list).toContain('125');
    expect(list).not.toMatch(/\b12\b/);
  });

  it('gives the map its basemaps once the lists have arrived', async () => {
    const { map } = await setup([testLayer()]);
    expect(map.calls).toContain('setBasemaps');
  });

  it('says so when there is no layer to show', async () => {
    const { el } = await setup([]);
    expect(el.textContent).toContain('There is no GIS layer you can see yet.');
  });

  it('shows the reason when the layers cannot be read', async () => {
    const { el } = await setup('fail');
    expect(el.querySelector('[role=alert]')!.textContent).toContain(
      'The map tile service is not available',
    );
  });

  it('chooses a zone and a scheme from what is loaded, and draws no village outline', async () => {
    const { fixture, el, http, map } = await setup([
      testLayer(),
      testLayer({ id: 4, datasetId: 2, name: 'Roads' }),
    ]);
    http
      .expectOne(`${GIS_API}/datasets`)
      .flush([testDataset(), testDataset({ id: 2, nodeCd: 11, nodeName: 'Scheme B' })]);
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    const scheme = el.querySelector('#map-scheme') as HTMLSelectElement;
    expect(scheme.options.length).toBe(3);
    scheme.value = '11';
    scheme.dispatchEvent(new Event('change'));
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    http.expectNone((r) => r.url.includes('/villages/'));
    expect(map.calls).not.toContain('setVillages');
  });

  it('opens a plot asked for by "Show on map": its file\'s scheme, its details, zoomed to it', async () => {
    const { fixture, el, http, map } = await setup(
      [testLayer(), testLayer({ id: 4, datasetId: 2, name: 'Roads' })],
      { layer: '4', feature: '1000000000701' },
    );
    http
      .expectOne(`${GIS_API}/datasets`)
      .flush([testDataset(), testDataset({ id: 2, nodeCd: 11, nodeName: 'Scheme B' })]);
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    expect((el.querySelector('#map-scheme') as HTMLSelectElement).value).toBe('11');
    http.expectOne(`${GIS_API}/layers/4/features/1000000000701`);
    expect(map.calls).toContain('highlight');
  });

  it('offers the plot tools where the person may change plots, and opens one on the clicked plot', async () => {
    const { fixture, el, http, map } = await setup([testLayer()], { layer: '3', feature: '9' });
    http.expectOne(`${GIS_API}/datasets`).flush([testDataset()]);
    http
      .expectOne('/api/v1/survey/map-changes/rights')
      .flush({ layers: [3], numbersHidden: [], outside: [{ nodeCd: 10, schemeCd: 10 }] });
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    http.expectOne(`${GIS_API}/layers/3/features/9`).flush({
      id: 9,
      properties: { Plot_No: '45' },
      bbox: [80.2, 26.6, 80.3, 26.7],
      geometryType: 'POLYGON',
      vertices: 5,
      areaSqM: 100,
      lengthM: 40,
      center: [80.25, 26.65],
      geometry: null,
      layerId: 3,
      layerName: 'Villages',
      datasetName: 'Kanpur villages',
    });
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    expect(el.querySelector('button[aria-label="Add a new plot"]')).not.toBeNull();
    // "Zoom to feature" uses the close zoom made for one plot, not the capped zoom for a whole file.
    [...el.querySelectorAll('app-feature-panel button')]
      .find((b) => b.textContent!.trim() === 'Zoom to feature')!
      .dispatchEvent(new Event('click'));
    expect(map.calls.at(-1)).toBe('fitFeature');
    [...el.querySelectorAll('app-feature-panel button')]
      .find((b) => b.textContent!.trim() === 'Split')!
      .dispatchEvent(new Event('click'));
    fixture.detectChanges();
    expect(el.querySelector('app-feature-panel')).toBeNull();
    expect(el.querySelector('app-plot-change')!.textContent).toContain('Split plot');
    // Close enough to draw lines across a house plot (zoom 18 left it some 25 pixels wide).
    expect(map.args.get('fit')).toEqual([
      [80.2, 26.6, 80.3, 26.7],
      { maxZoom: 20, padding: { top: 70, bottom: 60, right: 70, left: 420 } },
    ]);
    http.expectOne('/api/v1/survey/map-changes/plots/3/9');
  });

  it('on a phone: the layer list closes from its own header, and a plot to join stays above the panel below the map', async () => {
    const wide = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
    })) as typeof window.matchMedia;
    try {
      const { fixture, el, http, map } = await setup([testLayer()], { layer: '3', feature: '9' });
      http.expectOne(`${GIS_API}/datasets`).flush([testDataset()]);
      http
        .expectOne('/api/v1/survey/map-changes/rights')
        .flush({ layers: [3], numbersHidden: [], outside: [] });
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
      // The list was left open on a wide screen: on the phone it covers the map and its toggle.
      if (!el.querySelector('aside[aria-label="Layers"]')) {
        (el.querySelector('button[aria-label="Show the layer list"]') as HTMLButtonElement).click();
        fixture.detectChanges();
      }
      (
        el.querySelector('aside button[aria-label="Hide the layer list"]') as HTMLButtonElement
      ).click();
      fixture.detectChanges();
      expect(el.querySelector('aside[aria-label="Layers"]')).toBeNull();

      http.expectOne(`${GIS_API}/layers/3/features/9`).flush({
        id: 9,
        properties: { Plot_No: '45' },
        bbox: [80.2, 26.6, 80.3, 26.7],
        geometryType: 'POLYGON',
        vertices: 5,
        areaSqM: 100,
        lengthM: 40,
        center: [80.25, 26.65],
        geometry: null,
        layerId: 3,
        layerName: 'Villages',
        datasetName: 'Kanpur villages',
      });
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
      Object.defineProperty(el.querySelector('[role="application"]')!, 'clientHeight', {
        value: 700,
      });
      [...el.querySelectorAll('app-feature-panel button')]
        .find((b) => b.textContent!.trim() === 'Merge')!
        .dispatchEvent(new Event('click'));
      // 55% of the 700 px map for the panel, plus its gap; the "Go to" box above.
      expect(map.args.get('fit')![1]).toEqual({
        maxZoom: 19,
        padding: { top: 130, bottom: 445, right: 60, left: 20 },
      });
    } finally {
      window.matchMedia = wide;
    }
  });

  it('offers no plot tools where the plot number is hidden from the person (divide, join and new plot need one)', async () => {
    const { fixture, el, http } = await setup([testLayer()], { layer: '3', feature: '9' });
    http.expectOne(`${GIS_API}/datasets`).flush([testDataset()]);
    http
      .expectOne('/api/v1/survey/map-changes/rights')
      .flush({ layers: [3], numbersHidden: [3], outside: [] });
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    http.expectOne(`${GIS_API}/layers/3/features/9`).flush({
      id: 9,
      properties: {},
      bbox: [80.2, 26.6, 80.3, 26.7],
      geometryType: 'POLYGON',
      vertices: 5,
      areaSqM: 100,
      lengthM: 40,
      center: [80.25, 26.65],
      geometry: null,
      layerId: 3,
      layerName: 'Villages',
      datasetName: 'Kanpur villages',
    });
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    const buttons = [...el.querySelectorAll('app-feature-panel button')].map((b) =>
      b.textContent!.trim(),
    );
    expect(buttons).not.toContain('Boundary');
    expect(buttons).not.toContain('Split');
    expect(buttons).not.toContain('Merge');
    expect(el.querySelector('app-feature-panel')!.textContent).not.toContain('Change plot');
    expect(el.querySelector('button[aria-label="Add a new plot"]')).toBeNull();
  });

  it('offers no plot tools without the right', async () => {
    const { fixture, el, http } = await setup([testLayer()], { dataset: '1' });
    http.expectOne(`${GIS_API}/datasets`).flush([testDataset()]);
    http
      .expectOne('/api/v1/survey/map-changes/rights')
      .flush({ layers: [], numbersHidden: [], outside: [] });
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    expect(el.querySelector('button[aria-label="Add a new plot"]')).toBeNull();
  });

  it('offers the map tools by name', async () => {
    const { el } = await setup([testLayer()]);
    for (const label of [
      'Zoom in',
      'Zoom out',
      'Measure a distance',
      'Measure an area',
      'Full screen',
    ]) {
      expect(el.querySelector(`button[aria-label="${label}"]`)).not.toBeNull();
    }
  });

  it('loads a scheme with the files of its villages under it, with no Scheme / Village choice (a click opens the top plot, scheme plot first)', async () => {
    const villageLayer = testLayer({
      id: 8,
      datasetId: 50,
      name: 'Rampur',
      datasetName: 'Rampur',
      village: true,
    });
    const { fixture, el, http, map } = await setup([testLayer(), villageLayer]);
    const villageFile = testDataset({
      id: 50,
      name: 'Rampur',
      nodeCd: -7,
      nodeName: 'Rampur',
      ownerVillageId: 7,
      zoneCd: null,
      zoneName: null,
      villages: [{ id: 7, name: 'Rampur' }],
    });
    http.expectOne(`${GIS_API}/datasets`).flush([testDataset(), villageFile]);
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    const scheme = el.querySelector('#map-scheme') as HTMLSelectElement;
    expect([...scheme.options].map((o) => o.value)).toEqual(['', '10']);
    scheme.value = '10';
    scheme.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    http
      .match(() => true)
      .filter((r) => r.request.url.includes('survey-status'))
      .forEach((r) => r.flush({ approved: [], waiting: [] }));
    const page = fixture.componentInstance as unknown as {
      shownViews: () => { layer: GisLayer }[];
      identify: (hits: { layerId: number; featureId: number }[]) => void;
    };
    expect(page.shownViews().map((view) => view.layer.id)).toEqual([3, 8]);
    expect(map.calls).toContain('setLayers');
    expect(el.querySelector('[aria-label="Survey on"]')).toBeNull();

    // The scheme has its own tick: it hides the scheme's files and shows them again.
    const schemeBox = el.querySelector<HTMLInputElement>('#map-scheme-shown')!;
    expect(schemeBox.checked).toBe(true);
    // The row names the scheme's files (here the one file); the village file is listed under Villages.
    expect(el.querySelector('label[for=map-scheme-shown]')!.textContent).toContain(
      testLayer().datasetName,
    );
    expect(el.querySelector('label[for=map-scheme-shown]')!.textContent).not.toContain('Rampur');
    schemeBox.click();
    fixture.detectChanges();
    expect(schemeBox.checked).toBe(false);
    expect(el.querySelector<HTMLInputElement>('#village-8')!.checked).toBe(true);
    schemeBox.click();
    fixture.detectChanges();
    expect(schemeBox.checked).toBe(true);

    // The attached village is listed with a checkbox that hides and shows its file.
    const box = el.querySelector<HTMLInputElement>('#village-8')!;
    expect(el.querySelector('section[aria-label="Villages"]')!.textContent).toContain('Rampur');
    expect(box.checked).toBe(true);
    box.click();
    fixture.detectChanges();
    expect(box.checked).toBe(false);
    box.click();
    fixture.detectChanges();
    expect(box.checked).toBe(true);

    // A click on both plots opens the plot of the layer on top: the scheme's.
    page.identify([
      { layerId: 8, featureId: 1 },
      { layerId: 3, featureId: 2 },
    ]);
    http.expectOne(`${GIS_API}/layers/3/features/2`);
    http.expectNone(`${GIS_API}/layers/8/features/1`);

    // A click on the village's plot alone opens it.
    page.identify([{ layerId: 8, featureId: 1 }]);
    http.expectOne(`${GIS_API}/layers/8/features/1`);
  });
});
