import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { SurveyService } from '../../../../core/services/survey.service';
import { distance } from '../../../../shared/map/geo-math';
import type { MapEngine } from '../../../../shared/map/map-engine';
import { NewPlotDraft } from './new-plot-draft';

const API = '/api/v1/survey/map-changes';

describe('NewPlotDraft', () => {
  function setup(zoom = 17, layers = [3, 4]) {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const http = TestBed.inject(HttpTestingController);
    const calls: { name: string; args: unknown[] }[] = [];
    const record =
      (name: string, answer?: unknown) =>
      (...args: unknown[]) => {
        calls.push({ name, args });
        return answer;
      };
    const engine = {
      setSnap: record('setSnap'),
      addDrawPoint: record('addDrawPoint'),
      showShapes: record('showShapes'),
      view: () => ({ bbox: [80.9, 26.8, 80.91, 26.81], zoom }),
    } as unknown as MapEngine;
    const draft = new NewPlotDraft(
      TestBed.inject(SurveyService),
      () => engine,
      () => layers,
    );
    return { http, calls, draft };
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve));

  afterEach(() => TestBed.resetTestingModule());

  it('reads the plots of the view to snap to, once zoomed in', async () => {
    const { http, calls, draft } = setup();
    const load = draft.loadSnap();
    const asked = http.expectOne((request) => request.url === `${API}/snap`);
    expect(asked.request.params.get('layers')).toBe('3,4');
    expect(asked.request.params.get('bbox')).toBe('80.9000000,26.8000000,80.9100000,26.8100000');
    const square = {
      type: 'Polygon',
      coordinates: [
        [
          [80.9, 26.8],
          [80.901, 26.8],
          [80.9, 26.801],
          [80.9, 26.8],
        ],
      ],
    };
    asked.flush({ plots: [{ layerId: 3, featureId: 1, geometry: square }], more: true });
    await load;
    expect(calls.at(-1)).toEqual({ name: 'setSnap', args: [[square]] });
    expect(draft.snapState()).toBe('many');
  });

  it('asks nothing zoomed out, or with snapping off', async () => {
    const far = setup(14);
    await far.draft.loadSnap();
    far.http.expectNone(() => true);
    expect(far.draft.snapState()).toBe('zoom');
    expect(far.calls.at(-1)).toEqual({ name: 'setSnap', args: [null] });
    TestBed.resetTestingModule();
    const near = setup();
    near.draft.toggleSnap(false);
    await settle();
    near.http.expectNone(() => true);
    expect(near.draft.snapState()).toBe('off');
  });

  it('measures the outline with the side drawn to the pointer, and sees sides cross', () => {
    const { draft } = setup();
    draft.drawing(
      [
        [80.9, 26.8],
        [80.901, 26.8],
        [80.901, 26.801],
      ],
      [80.9, 26.801],
    );
    const live = draft.live();
    expect(live.corners).toBe(3);
    expect(live.side).toBeCloseTo(distance([80.901, 26.801], [80.9, 26.801]), 6);
    expect(live.area).toBeGreaterThan(9_000);
    expect(live.crosses).toBe(false);
    draft.drawing(
      [
        [80.9, 26.8],
        [80.901, 26.801],
        [80.901, 26.8],
      ],
      [80.9, 26.801],
    );
    expect(draft.live().crosses).toBe(true);
  });

  it('places a typed side from the last corner towards where the pointer was, in metres or feet', () => {
    const { draft, calls } = setup();
    draft.drawing([[80.9, 26.8]], [80.9, 26.81]);
    expect(draft.sideBearing()).toBe(0);
    draft.unit.set('ft');
    draft.sideText.set('100');
    draft.typeSide();
    const corner = calls.find((call) => call.name === 'addDrawPoint')!.args[0] as [number, number];
    expect(distance([80.9, 26.8], corner)).toBeCloseTo(30.48, 4);
    expect(corner[0]).toBeCloseTo(80.9, 9);
    expect(draft.sideText()).toBe('');
  });

  it('refuses a side that is not a length', () => {
    const { draft, calls } = setup();
    draft.drawing([[80.9, 26.8]], [80.9, 26.81]);
    for (const text of ['abc', '-3', '0', '20000']) {
      draft.sideText.set(text);
      draft.typeSide();
      expect(draft.typeError()).toBe('Type the length of the side as a number, for example 12.5');
    }
    expect(calls.some((call) => call.name === 'addDrawPoint')).toBe(false);
  });

  it('keeps the answers of questions the new file still asks', async () => {
    const { http, draft } = setup();
    draft.values.set({ owner: 'Ravi', gone: 'x' });
    const load = draft.loadFields({ layerId: 3 });
    http.expectOne(`${API}/new-plot/fields?layerId=3`).flush({
      fields: [
        {
          key: 'owner',
          label: 'Owner',
          type: 'TEXT',
          access: 'EDITABLE',
          source: 'FILE',
          required: true,
        },
        {
          key: 'use',
          label: 'Use',
          type: 'TEXT',
          access: 'EDITABLE',
          source: 'FILE',
          required: false,
        },
      ],
    });
    await load;
    expect(draft.values()).toEqual({ owner: 'Ravi', use: null });
  });

  it('uses only the answer to the newest check and shows what breaks a rule in red', async () => {
    const { http, draft, calls } = setup();
    const shape = { type: 'Point', coordinates: [0, 0] } as never;
    draft.scheduleCheck({ layerId: 3 }, shape, '45');
    draft.scheduleCheck({ layerId: 3 }, shape, '46');
    expect(draft.checking()).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 350));
    const check = http.expectOne(`${API}/new-plot/check`);
    expect(check.request.body.plotNo).toBe('46');
    const covered = { type: 'Polygon', coordinates: [] };
    check.flush({
      areaSqM: 10,
      perimeterM: 13,
      valid: true,
      tooSmall: false,
      thin: false,
      away: false,
      plotNoUsed: false,
      overlaps: [{ layerId: 3, featureId: 7, plotNo: null, areaSqM: 1, geometry: covered }],
      outside: null,
      problem: 'The new plot covers part of another plot. Move its corners off that plot',
    });
    await settle();
    expect(draft.checking()).toBe(false);
    expect(draft.passes()).toBe(false);
    expect(draft.rules().find((rule) => !rule.ok)?.text).toBe('Covers a plot');
    expect(calls.at(-1)).toEqual({
      name: 'showShapes',
      args: [[{ geometry: covered, kind: 'bad' }]],
    });
  });

  it('stops snapping when the panel closes', () => {
    const { draft, calls } = setup();
    draft.dispose();
    expect(calls.at(-1)).toEqual({ name: 'setSnap', args: [null] });
  });
});
