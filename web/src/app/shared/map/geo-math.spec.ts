import {
  bearing,
  destination,
  distance,
  formatArea,
  formatCoordinate,
  formatLength,
  parseLatLon,
  ringArea,
  sidesCross,
  toUtm,
} from './geo-math';

describe('geo-math', () => {
  it('measures a degree of longitude on the equator as about 111.2 km', () => {
    expect(distance([0, 0], [1, 0]) / 1000).toBeCloseTo(111.19, 1);
  });

  it('measures the area of a one-degree square at the equator as about 12,360 sq km', () => {
    const area =
      ringArea([
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ]) / 1e6;
    expect(area).toBeGreaterThan(12300);
    expect(area).toBeLessThan(12400);
  });

  it('converts Lucknow to UTM zone 44N', () => {
    const utm = toUtm([80.9462, 26.8467]);
    expect(utm.zone).toBe(44);
    expect(utm.north).toBe(true);
    expect(utm.easting).toBeGreaterThan(490_000);
    expect(utm.easting).toBeLessThan(500_000);
    expect(utm.northing).toBeGreaterThan(2_960_000);
    expect(utm.northing).toBeLessThan(2_980_000);
  });

  it('writes coordinates in each format', () => {
    expect(formatCoordinate([80.9462, 26.8467], 'dd')).toBe('26.846700, 80.946200');
    expect(formatCoordinate([80.5, 26.25], 'dms')).toBe('26° 15′ 00.00″ N, 80° 30′ 00.00″ E');
    expect(formatCoordinate([80.9462, 26.8467], 'utm')).toMatch(/^Zone 44N/);
  });

  it('chooses readable units', () => {
    expect(formatLength(950)).toBe('950 m');
    expect(formatLength(12_340)).toBe('12.34 km');
    expect(formatArea(5000)).toBe('5,000 sq m');
    expect(formatArea(25_000)).toBe('2.5 ha');
    expect(formatArea(3_500_000)).toBe('3.5 sq km');
  });

  it('reads "latitude, longitude" and refuses anything that is not a place on Earth', () => {
    expect(parseLatLon('26.8467, 80.9462')).toEqual([80.9462, 26.8467]);
    expect(parseLatLon('26.8467 80.9462')).toEqual([80.9462, 26.8467]);
    expect(parseLatLon('126, 80')).toBeNull();
    expect(parseLatLon('Lucknow')).toBeNull();
  });

  it('finds the bearing between two points and the point a distance along one', () => {
    expect(bearing([80, 26], [80, 27])).toBeCloseTo(0, 6);
    expect(bearing([80, 26], [81, 26])).toBeCloseTo(89.78, 1);
    const end = destination([80.9462, 26.8467], 63, 12.5);
    expect(distance([80.9462, 26.8467], end)).toBeCloseTo(12.5, 6);
    expect(bearing([80.9462, 26.8467], end)).toBeCloseTo(63, 4);
  });

  it('finds sides that cross, but not sides that only share a corner', () => {
    const square = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ] as [number, number][];
    const bowTie = [
      [0, 0],
      [1, 1],
      [1, 0],
      [0, 1],
    ] as [number, number][];
    expect(sidesCross(square, true)).toBe(false);
    expect(sidesCross(bowTie, true)).toBe(true);
    // Open, the bow tie's last side (back to the first corner) is not drawn yet, and the others do not cross.
    expect(sidesCross(bowTie.slice(0, 3), false)).toBe(false);
  });
});
