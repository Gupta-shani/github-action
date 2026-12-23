import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { GisService } from '../../../core/services/gis.service';
import { MAP_ENGINE, type MapEngine } from '../../../shared/map/map-engine';
import { PlotMap } from './plot-map';

const SQUARE = {
  type: 'Polygon',
  coordinates: [[[81.8, 25.4], [81.81, 25.4], [81.81, 25.41], [81.8, 25.41], [81.8, 25.4]]],
};
const BASEMAPS = [{ id: 1, name: 'Streets' }];

/** A map engine that keeps what it was given. */
function recordingEngine() {
  const seen = {
    basemaps: [] as unknown[],
    preview: null as GeoJSON.FeatureCollection | null,
    fit: null as unknown,
    destroyed: false,
  };
  const engine = {
    ready: Promise.resolve(),
    setBasemaps: (basemaps: unknown) => void seen.basemaps.push(basemaps),
    setPreview: (data: GeoJSON.FeatureCollection) => void (seen.preview = data),
    fit: (box: unknown, options: unknown) => void (seen.fit = { box, options }),
    destroy: () => void (seen.destroyed = true),
  } as unknown as MapEngine;
  return { engine, seen };
}

async function setup(inputs: { shape?: unknown; point?: unknown }, basemaps: () => Promise<unknown> = async () => BASEMAPS) {
  const { engine, seen } = recordingEngine();
  TestBed.configureTestingModule({
    providers: [
      { provide: MAP_ENGINE, useValue: () => engine },
      { provide: GisService, useValue: { basemaps: vi.fn(basemaps) } },
    ],
  });
  const fixture = TestBed.createComponent(PlotMap);
  for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
  fixture.detectChanges();
  await new Promise((resolve) => setTimeout(resolve));
  fixture.detectChanges();
  return { fixture, seen, el: fixture.nativeElement as HTMLElement };
}

describe('PlotMap', () => {
  it('draws the plot and the point picked on the basemap, zoomed to them', async () => {
    const { seen, el } = await setup({ shape: SQUARE, point: { lat: 25.405, lon: 81.805 } });
    expect(seen.basemaps).toEqual([BASEMAPS]);
    expect(seen.preview!.features.map((f) => f.geometry.type)).toEqual(['Polygon', 'Point']);
    expect((seen.preview!.features[1]!.geometry as GeoJSON.Point).coordinates).toEqual([81.805, 25.405]);
    expect(seen.fit).toMatchObject({ options: { maxZoom: 19, animate: false } });
    expect(el.querySelector('[role="application"]')!.getAttribute('aria-label')).toBe('Map of the plot');
    expect(el.querySelector('[role="alert"]')).toBeNull();
  });

  it('draws the point alone when the plot has no shape', async () => {
    const { seen } = await setup({ point: { lat: 25.4, lon: 81.8 } });
    expect(seen.preview!.features.map((f) => f.geometry.type)).toEqual(['Point']);
  });

  it('says so when the basemaps cannot be read', async () => {
    const { el, seen } = await setup({ shape: SQUARE }, () => Promise.reject(new Error('offline')));
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('The map could not be loaded.');
    expect(seen.preview).toBeNull();
  });

  it('closes the map with the page, and an answer arriving later draws nothing', async () => {
    let answer!: (value: unknown) => void;
    const { fixture, seen } = await setup({ shape: SQUARE }, () => new Promise((resolve) => (answer = resolve)));
    fixture.destroy();
    expect(seen.destroyed).toBe(true);
    answer(BASEMAPS);
    await new Promise((resolve) => setTimeout(resolve));
    expect(seen.basemaps).toEqual([]);
    expect(seen.preview).toBeNull();
  });
});
