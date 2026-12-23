import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import type { EngineOptions } from '../../../../shared/map/map-engine';
import { MAP_ENGINE } from '../../../../shared/map/map-engine';
import {
  fakeMapEngine,
  supportDialogs,
  testBasemap,
  testDataset,
} from '../../../../shared/map/testing';
import { GIS_API } from '../../../../core/services/gis.service';
import { DatasetMap } from './dataset-map';

const COLOURS = '/api/v1/survey/form/colours';
const plots = (id: number, datasetId = 1) => ({
  id,
  name: `Plots ${id}`,
  datasetId,
  geometryType: 'POLYGON',
  style: {},
  attributes: [],
  version: 1,
  bbox: null,
});

describe('DatasetMap', () => {
  function render(
    layers: unknown[],
    basemaps: unknown[] = [],
    { download = false, colours = true, datasets = [] as unknown[] } = {},
  ) {
    supportDialogs();
    const map = fakeMapEngine();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), map.provider],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(DatasetMap);
    fixture.componentRef.setInput('dataset', testDataset());
    fixture.componentRef.setInput('download', download);
    fixture.detectChanges();
    http.expectOne(`${GIS_API}/basemaps`).flush(basemaps);
    http.expectOne(`${GIS_API}/layers`).flush(layers);
    http.expectOne(`${GIS_API}/datasets`).flush(datasets);
    const answer = http.expectOne(COLOURS);
    if (colours) answer.flush({ approvedColour: '#16a34a', waitingColour: '#f59e0b' });
    else answer.flush(null, { status: 404, statusText: 'Not Found' });
    return { fixture, map, http };
  }

  it('colours the surveyed plots of each of its layers, from one small list per layer, and shows the key', async () => {
    const { fixture, map, http } = render([plots(5), plots(6), plots(8, 2)]);
    await new Promise((done) => setTimeout(done));
    http.expectOne(`${GIS_API}/layers/5/survey-status`).flush({ approved: [9], waiting: [11] });
    http.expectOne(`${GIS_API}/layers/6/survey-status`).flush({ approved: [], waiting: [] });
    http.expectNone(`${GIS_API}/layers/8/survey-status`);
    await new Promise((done) => setTimeout(done));
    fixture.detectChanges();
    expect(map.calls.filter((call) => call === 'setSurveyed').length).toBe(2);
    const key = (fixture.nativeElement as HTMLElement).querySelector(
      'section[aria-label="Surveyed plots"]',
    )!;
    expect(key.textContent).toContain('Survey approved');
    expect(key.textContent).toContain('Survey waiting for review');
  });

  it('keeps every plot in its style when the API gives no survey colours', async () => {
    const { fixture, map, http } = render([plots(5)], [], { colours: false });
    await new Promise((done) => setTimeout(done));
    fixture.detectChanges();
    expect(map.calls).toContain('setLayers');
    http.expectNone(`${GIS_API}/layers/5/survey-status`);
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('section[aria-label="Surveyed plots"]'),
    ).toBeNull();
  });

  it('offers no download unless asked to', async () => {
    const { fixture } = render([plots(5)]);
    await new Promise((done) => setTimeout(done));
    fixture.detectChanges();
    expect(
      (fixture.nativeElement as HTMLElement).querySelector('section[aria-label="Download latest"]'),
    ).toBeNull();
  });

  it('downloads the latest data of the file, in the kind of file that was uploaded unless another format is chosen', async () => {
    const save = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const { fixture, http } = render([plots(5)], [], { download: true });
    await new Promise((done) => setTimeout(done));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const panel = el.querySelector('section[aria-label="Download latest"]')!;
    const format = panel.querySelector('#latest-format') as HTMLSelectElement;
    expect(format.value).toBe('kml');
    const button = () =>
      [...panel.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Download')!;

    button().click();
    const first = http.expectOne({ method: 'POST', url: `${GIS_API}/layers/5/export-link` });
    expect(first.request.body).toEqual({ format: 'kml' });
    first.flush({ url: '/api/v1/gis/downloads/abc', fileName: 'Plots.kml', rows: 120 });
    await new Promise((done) => setTimeout(done));
    expect(save).toHaveBeenCalledTimes(1);

    format.value = 'shp';
    format.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    button().click();
    http
      .expectOne({ method: 'POST', url: `${GIS_API}/layers/5/export-link` })
      .flush({ message: 'You may not export this file' }, { status: 403, statusText: 'Forbidden' });
    await new Promise((done) => setTimeout(done));
    fixture.detectChanges();
    expect(panel.querySelector('[role=alert]')!.textContent).toContain(
      'You may not export this file',
    );
    expect(save).toHaveBeenCalledTimes(1);
    save.mockRestore();
  });

  it('names each layer on its download button when the file has more than one', async () => {
    const { fixture } = render([plots(5), plots(6)], [], { download: true });
    await new Promise((done) => setTimeout(done));
    fixture.detectChanges();
    const labels = [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll(
        'section[aria-label="Download latest"] button',
      ),
    ].map((b) => b.textContent?.trim());
    expect(labels).toEqual(['Download Plots 5', 'Download Plots 6']);
  });

  it('draws only the layers of its own file and zooms to the file', async () => {
    const { fixture, map } = render([
      {
        id: 5,
        datasetId: 1,
        geometryType: 'POLYGON',
        style: {},
        attributes: [],
        version: 1,
        bbox: null,
      },
      {
        id: 6,
        datasetId: 2,
        geometryType: 'POLYGON',
        style: {},
        attributes: [],
        version: 1,
        bbox: null,
      },
    ]);
    await new Promise((done) => setTimeout(done));
    expect(map.calls).toContain('setLayers');
    expect(map.calls).toContain('fit');
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('no layers');
  });

  it('hides and shows the layers of the scheme from its toggle', async () => {
    const { fixture, map } = render([
      {
        id: 5,
        datasetId: 1,
        geometryType: 'POLYGON',
        style: {},
        attributes: [],
        version: 1,
        bbox: null,
      },
    ]);
    await new Promise((done) => setTimeout(done));
    fixture.detectChanges();
    const box = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
      '#file-scheme',
    )!;
    expect(box.checked).toBe(true);
    const before = map.calls.filter((call) => call === 'setLayers').length;
    box.checked = false;
    box.dispatchEvent(new Event('change'));
    expect(map.calls.filter((call) => call === 'setLayers').length).toBe(before + 1);
  });

  it('lists the basemaps and switches the map to the one chosen', async () => {
    const { fixture, map } = render([], [testBasemap()]);
    await new Promise((done) => setTimeout(done));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('button[aria-haspopup="true"]')!.click();
    fixture.detectChanges();
    const radios = el.querySelectorAll<HTMLInputElement>('input[name="file-basemap"]');
    expect(radios.length).toBe(2);
    radios[0]!.click();
    expect(map.calls).toContain('setBasemap');
  });

  it('says so when the file has no layer to show', async () => {
    const { fixture } = render([]);
    await new Promise((done) => setTimeout(done));
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      'This file has no layers to show.',
    );
  });

  it('shows the attributes of a clicked feature, and closes them again', async () => {
    supportDialogs();
    let click: NonNullable<EngineOptions['onClick']> = () => undefined;
    const map = fakeMapEngine();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: MAP_ENGINE,
          useValue: (_: HTMLElement, options: EngineOptions) => {
            click = options.onClick!;
            return map.engine;
          },
        },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(DatasetMap);
    fixture.componentRef.setInput('dataset', testDataset());
    fixture.detectChanges();
    http.expectOne(`${GIS_API}/basemaps`).flush([]);
    http.expectOne(COLOURS).flush(null, { status: 404, statusText: 'Not Found' });
    http.expectOne(`${GIS_API}/layers`).flush([
      {
        id: 5,
        datasetId: 1,
        geometryType: 'LINESTRING',
        style: {},
        attributes: [],
        version: 1,
        bbox: null,
      },
    ]);
    http.expectOne(`${GIS_API}/datasets`).flush([]);
    await new Promise((done) => setTimeout(done));
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('app-feature-panel')).toBeNull();
    click([{ layerId: 5, featureId: 9 }], [0, 0]);
    fixture.detectChanges();
    http.expectOne(`${GIS_API}/layers/5/features/9`).flush({
      id: 9,
      layerId: 5,
      layerName: 'Roads',
      datasetName: 'Kanpur villages',
      properties: { name: 'Ring road', lanes: 4 },
      geometryType: 'LINESTRING',
      vertices: 12,
      areaSqM: null,
      lengthM: 1200,
      center: [80.3, 26.4],
      bbox: [80.2, 26.3, 80.4, 26.5],
      geometry: null,
    });
    await new Promise((done) => setTimeout(done));
    fixture.detectChanges();
    expect(el.textContent).toContain('Ring road');
    expect(el.textContent).toContain('lanes');
    expect(el.querySelector('app-attribute-table')).toBeNull();
    [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Open table')!.click();
    fixture.detectChanges();
    expect(el.querySelector('app-attribute-table')).not.toBeNull();
    (
      el.querySelector('button[aria-label="Close feature information"]') as HTMLButtonElement
    ).click();
    fixture.detectChanges();
    expect(el.querySelector('app-feature-panel')).toBeNull();
  });

  it('draws no village outline: only the layers of the file, as uploaded', async () => {
    const { fixture, map, http } = render([]);
    await new Promise((done) => setTimeout(done));
    http.expectNone((r) => r.url.includes('/villages/'));
    expect(
      (fixture.nativeElement as HTMLElement).querySelector(
        'section[aria-label="Village boundaries"]',
      ),
    ).toBeNull();
    expect(map.calls).not.toContain('setVillages');
  });

  it('brings the files of its villages, and only what is ticked opens on a click', async () => {
    let click: NonNullable<EngineOptions['onClick']> = () => undefined;
    const map = fakeMapEngine();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: MAP_ENGINE,
          useValue: (_: HTMLElement, options: EngineOptions) => {
            click = options.onClick!;
            return map.engine;
          },
        },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(DatasetMap);
    fixture.componentRef.setInput('dataset', testDataset());
    fixture.detectChanges();
    const layer = (id: number, datasetId: number) => ({
      id,
      datasetId,
      geometryType: 'POLYGON',
      style: {},
      attributes: [],
      version: 1,
      bbox: null,
    });
    http.expectOne(`${GIS_API}/basemaps`).flush([]);
    http.expectOne(COLOURS).flush(null, { status: 404, statusText: 'Not Found' });
    http.expectOne(`${GIS_API}/layers`).flush([layer(5, 1), layer(8, 2), layer(9, 3)]);
    // The file lies in village 7 (file 2); file 3 is another village's.
    http
      .expectOne(`${GIS_API}/datasets`)
      .flush([
        testDataset({ id: 2, nodeCd: -7, ownerVillageId: 7, bbox: [80, 25, 81, 26] }),
        testDataset({ id: 3, nodeCd: -8, ownerVillageId: 8 }),
      ]);
    await new Promise((done) => setTimeout(done));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    // No village file is loaded until it is ticked.
    click([{ layerId: 8, featureId: 1 }], [0, 0]);
    http.expectNone(`${GIS_API}/layers/8/features/1`);

    el.querySelector<HTMLInputElement>('#file-village-7')!.click();
    fixture.detectChanges();
    // Ticking it took the map to the village's file (the file itself fitted once on opening).
    expect(map.calls.filter((call) => call === 'fit').length).toBe(2);
    click([{ layerId: 9, featureId: 1 }], [0, 0]);
    http.expectNone(`${GIS_API}/layers/9/features/1`);
    // The scheme's own plots still open.
    click([{ layerId: 5, featureId: 1 }], [0, 0]);
    http.expectOne(`${GIS_API}/layers/5/features/1`);
    click([{ layerId: 8, featureId: 1 }], [0, 0]);
    http.expectOne(`${GIS_API}/layers/8/features/1`);

    // The panel lists only the village of this file; hiding it stops its clicks, showing it brings them back.
    const boxes = el.querySelectorAll<HTMLInputElement>('#file-villages input[type="checkbox"]');
    expect(boxes.length).toBe(1);
    expect(el.querySelector('#file-villages')!.textContent).toContain('Rampur');
    expect(boxes[0].checked).toBe(true);
    boxes[0].click();
    fixture.detectChanges();
    expect(boxes[0].checked).toBe(false);
    click([{ layerId: 8, featureId: 2 }], [0, 0]);
    http.expectNone(`${GIS_API}/layers/8/features/2`);
    boxes[0].click();
    fixture.detectChanges();
    click([{ layerId: 8, featureId: 2 }], [0, 0]);
    http.expectOne(`${GIS_API}/layers/8/features/2`);
    // Ticking the scheme again takes the map back to its file.
    const fits = map.calls.filter((call) => call === 'fit').length;
    el.querySelector<HTMLInputElement>('#file-scheme')!.click();
    el.querySelector<HTMLInputElement>('#file-scheme')!.click();
    expect(map.calls.filter((call) => call === 'fit').length).toBe(fits + 1);
    const buttons = [...el.querySelectorAll('#file-villages button')].map((b) =>
      b.textContent?.trim(),
    );
    expect(buttons).toEqual(expect.arrayContaining(['Show all', 'Hide all', 'Zoom to']));
  });
});
