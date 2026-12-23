import { describe, expect, it } from 'vitest';
import { checkShape, clockIsOff, MAX_VERTICES } from './submit-checks.js';

const NOW = Date.parse('2026-11-20T10:00:00Z');
const at = (seconds: number) => NOW + seconds * 1000;

describe('checkShape', () => {
  it('accepts a polygon and a point', () => {
    expect(() =>
      checkShape({
        type: 'Polygon',
        coordinates: [
          [
            [80, 26],
            [81, 26],
            [81, 27],
            [80, 26],
          ],
        ],
      }),
    ).not.toThrow();
    expect(() =>
      checkShape({ type: 'Point', coordinates: [80, 26] }),
    ).not.toThrow();
  });

  it('refuses what is not a shape', () => {
    expect(() => checkShape(null)).toThrow(/point, line or polygon/);
    expect(() =>
      checkShape({ type: 'GeometryCollection', geometries: [] }),
    ).toThrow(/point, line or polygon/);
    expect(() => checkShape({ type: 'Point', coordinates: 'x' })).toThrow(
      /coordinates/,
    );
    expect(() => checkShape({ type: 'Point', coordinates: [200, 26] })).toThrow(
      /outside the earth/,
    );
    expect(() =>
      checkShape({ type: 'Point', coordinates: [80, Number.NaN] }),
    ).toThrow(/outside the earth/);
    // Beyond web Mercator's edge the map cannot store it.
    expect(() => checkShape({ type: 'Point', coordinates: [80, 89] })).toThrow(
      /outside the earth/,
    );
  });

  it('refuses a shape with too many points or too deep', () => {
    const ring = Array.from({ length: MAX_VERTICES + 1 }, () => [80, 26]);
    expect(() => checkShape({ type: 'LineString', coordinates: ring })).toThrow(
      /more than/,
    );
    expect(() =>
      checkShape({ type: 'Point', coordinates: [[[[[[80, 26]]]]]] }),
    ).toThrow(/coordinates/);
  });
});

describe('clockIsOff', () => {
  it('compares an online phone with the server clock', () => {
    expect(
      clockIsOff({
        deviceMs: at(-60),
        nowMs: NOW,
        sentOffline: false,
        fixMs: null,
      }),
    ).toBe(false);
    expect(
      clockIsOff({
        deviceMs: at(-3600),
        nowMs: NOW,
        sentOffline: false,
        fixMs: null,
      }),
    ).toBe(true);
  });

  it('does not let "sent offline" skip the check', () => {
    // An hour wrong, claimed offline, with a GPS fix from the real time: the phone clock is off.
    expect(
      clockIsOff({
        deviceMs: at(-7200),
        nowMs: NOW,
        sentOffline: true,
        fixMs: at(-3600),
      }),
    ).toBe(true);
    expect(
      clockIsOff({
        deviceMs: at(-7200),
        nowMs: NOW,
        sentOffline: true,
        fixMs: null,
      }),
    ).toBe(true);
  });

  it('accepts an honest offline survey: old, but the same time as its GPS fix', () => {
    expect(
      clockIsOff({
        deviceMs: at(-7200),
        nowMs: NOW,
        sentOffline: true,
        fixMs: at(-7230),
      }),
    ).toBe(false);
  });

  it('refuses an offline survey from the future or over a week old', () => {
    expect(
      clockIsOff({
        deviceMs: at(3600),
        nowMs: NOW,
        sentOffline: true,
        fixMs: at(3600),
      }),
    ).toBe(true);
    expect(
      clockIsOff({
        deviceMs: at(-8 * 86400),
        nowMs: NOW,
        sentOffline: true,
        fixMs: at(-8 * 86400),
      }),
    ).toBe(true);
  });
});
