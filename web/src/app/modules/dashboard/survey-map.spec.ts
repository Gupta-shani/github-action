import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { type EngineOptions, MAP_ENGINE, type MapEngine } from '../../shared/map/map-engine';
import { testBasemap, testDataset, testLayer } from '../../shared/map/testing';
import { GisService } from '../../core/services/gis.service';
import { type MapSurvey, type Project, STATUS_COLOR } from './dashboard.model';
import { SurveyMap } from './survey-map';

const scheme = (id: string, name: string): Project => ({
  id,
  zone: 'z1',
  name,
  features: 10,
  failedFiles: 0,
  lat: 25.4,
  lon: 81.8,
});
const SURVEYS: MapSurvey[] = [
  { id: '7', scheme: '10', status: 'approved', lon: 81.81, lat: 25.41 },
  { id: '8', scheme: '10', status: 'rejected', lon: 81.82, lat: 25.42 },
];

describe('SurveyMap', () => {
  /** A map that records what it is asked to do, and the click handlers it was given. */
  async function setup(permissions = ['gis_file.VIEW']) {
    const calls: { name: string; args: unknown[] }[] = [];
    let options!: EngineOptions;
    const engine = new Proxy({ ready: Promise.resolve() } as Record<string | symbol, unknown>, {
      get: (target, key) =>
        key in target
          ? target[key]
          : (...args: unknown[]) => calls.push({ name: String(key), args }),
    }) as unknown as MapEngine;
    const asked: string[] = [];
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { can: (p: string) => permissions.includes(p) } },
        {
          provide: MAP_ENGINE,
          useValue: (_: HTMLElement, given: EngineOptions) => {
            options = given;
            return engine;
          },
        },
        {
          provide: GisService,
          useValue: {
            basemaps: async () => (asked.push('basemaps'), [testBasemap()]),
            layers: async () => (
              asked.push('layers'),
              [testLayer({ id: 1, datasetId: 100 }), testLayer({ id: 2, datasetId: 200 })]
            ),
            datasets: async () => (
              asked.push('datasets'),
              [testDataset({ id: 100, nodeCd: 10 }), testDataset({ id: 200, nodeCd: 12 })]
            ),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(SurveyMap);
    fixture.componentRef.setInput('schemes', [scheme('10', 'Yojana 1')]);
    fixture.componentRef.setInput('surveys', SURVEYS);
    fixture.componentRef.setInput('label', 'Map of 2 surveyed areas.');
    fixture.detectChanges();
    for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
    const last = (name: string) => calls.filter((call) => call.name === name).at(-1)?.args;
    return { fixture, calls, last, asked, options: () => options };
  }

  afterEach(() => TestBed.resetTestingModule());

  it('draws the basemap, the layers of the schemes shown only, and a dot per survey in its review colour', async () => {
    const { last } = await setup();
    expect(last('setBasemaps')![0]).toEqual([testBasemap()]);
    expect(
      (last('setLayers')![0] as { id: number; visible: boolean }[]).map((l) => [l.id, l.visible]),
    ).toEqual([[1, true]]);
    const dots = last('setPreview')![0] as GeoJSON.FeatureCollection;
    expect(dots.features.map((f) => f.properties)).toEqual([
      { survey: '7', color: STATUS_COLOR.approved },
      { survey: '8', color: STATUS_COLOR.rejected },
    ]);
    expect(last('fit')![0]).not.toBeNull();
  });

  it('follows another choice of schemes', async () => {
    const { fixture, last } = await setup();
    fixture.componentRef.setInput('schemes', [
      scheme('10', 'Yojana 1'),
      scheme('12', 'Pda Scheme z2'),
    ]);
    fixture.detectChanges();
    expect((last('setLayers')![0] as { id: number }[]).map((l) => l.id)).toEqual([1, 2]);
  });

  it('picks the scheme of a clicked plot, and opens the survey of a clicked dot', async () => {
    const { fixture, options } = await setup(['gis_file.VIEW', 'survey.VIEW']);
    // The basemap's credit is a fixed line: no "i" button to open and close it on the dashboard.
    expect(options().plainAttribution).toBe(true);
    const picked: string[] = [];
    fixture.componentInstance.pick.subscribe((id) => picked.push(id));
    options().onClick!([{ layerId: 2, featureId: 5 }], [81.8, 25.4]);
    options().onClick!([], [81.8, 25.4]); // the basemap: nothing
    expect(picked).toEqual(['12']);
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    options().onPreviewClick!({ survey: '8' }, [81.8, 25.4]);
    options().onPreviewClick!(null, [81.8, 25.4]);
    expect(navigate.mock.calls).toEqual([[['/survey/submissions', '8']]]);
  });

  it('does not open a survey for a role that may not see surveys', async () => {
    const { options } = await setup();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    options().onPreviewClick!({ survey: '8' }, [81.8, 25.4]);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('opens the Map page, on the chosen scheme, and offers all schemes again', async () => {
    const { fixture } = await setup();
    const page = fixture.nativeElement as HTMLElement;
    const button = (text: string) =>
      [...page.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
    expect(button('Show all schemes')).toBeUndefined();
    fixture.componentRef.setInput('selected', '10');
    fixture.detectChanges();
    const picked: string[] = [];
    fixture.componentInstance.pick.subscribe((id) => picked.push(id));
    button('Show all schemes')!.click();
    expect(picked).toEqual(['10']);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    button('Open in Map')!.click();
    expect(navigate.mock.calls[0]).toEqual([['/map'], { queryParams: { dataset: 100 } }]);
  });

  it('shows the basemap and the dots only to a role that may not see GIS files', async () => {
    const { fixture, last, asked } = await setup([]);
    expect(asked).toEqual(['basemaps']);
    expect(last('setLayers')![0]).toEqual([]);
    expect((last('setPreview')![0] as GeoJSON.FeatureCollection).features.length).toBe(2);
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('Open in Map');
  });

  it('removes the map when the dashboard closes', async () => {
    const { fixture, calls } = await setup();
    fixture.destroy();
    expect(calls.some((call) => call.name === 'destroy')).toBe(true);
  });
});
