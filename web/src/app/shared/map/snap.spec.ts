import type * as GeoJSON from 'geojson';
import type { Position } from './geo-math';
import { SnapIndex } from './snap';

/** A flat screen: 1 degree = 1000 pixels, so distances are easy to read. */
const screen = { project: ([x, y]: Position) => ({ x: x * 1000, y: -y * 1000 }) };
const plot: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [0, 0],
      [0.1, 0],
      [0.1, 0.1],
      [0, 0.1],
      [0, 0],
    ],
  ],
};

describe('SnapIndex', () => {
  const index = new SnapIndex([plot]);

  it('pulls the pointer onto a corner within reach', () => {
    expect(index.snap([0.104, 0.097], screen, 10, 0.01)).toEqual({
      position: [0.1, 0.1],
      kind: 'corner',
    });
  });

  it('pulls the pointer onto the nearest side when no corner is within reach', () => {
    const snapped = index.snap([0.05, 0.006], screen, 10, 0.01)!;
    expect(snapped.kind).toBe('edge');
    expect(snapped.position[0]).toBeCloseTo(0.05, 9);
    expect(snapped.position[1]).toBeCloseTo(0, 9);
  });

  it('prefers a corner to a side that is a little nearer', () => {
    expect(index.snap([0.009, 0.001], screen, 10, 0.01)?.kind).toBe('corner');
  });

  it('leaves the pointer alone out of reach', () => {
    expect(index.snap([0.05, 0.05], screen, 10, 0.01)).toBeNull();
    expect(new SnapIndex([]).snap([0, 0], screen, 10, 0.01)).toBeNull();
  });

  it('reads every ring of a multipolygon, holes too', () => {
    const multi: GeoJSON.MultiPolygon = {
      type: 'MultiPolygon',
      coordinates: [
        plot.coordinates,
        [
          [
            [1, 1],
            [1.1, 1],
            [1.1, 1.1],
            [1, 1],
          ],
        ],
      ],
    };
    const both = new SnapIndex([multi]);
    expect(both.size).toBe(2);
    expect(both.snap([1.101, 1.001], screen, 10, 0.01)?.position).toEqual([1.1, 1]);
  });
});
