import {
  BENDS,
  breathe,
  OVERLAY,
  SCREEN,
  slide,
  WATER_BOX,
  waterScale,
  waterShader,
} from './river-painter';

describe('RiverPainter', () => {
  it('keeps every bend inside the canvas box, which reaches the stage edge for the mirrored copies', () => {
    for (const b of BENDS) {
      expect(b.x).toBeGreaterThanOrEqual(WATER_BOX.x);
      expect(b.y).toBeGreaterThanOrEqual(WATER_BOX.y);
      expect(b.y + b.bh).toBeLessThanOrEqual(WATER_BOX.y + WATER_BOX.h);
    }
    expect(WATER_BOX.x + WATER_BOX.w).toBe(1672);
  });

  it('draws as sharp as the screen shows the photo, never above one canvas pixel per stage pixel', () => {
    expect(waterScale(0.82, 1)).toBeCloseTo(0.82);
    expect(waterScale(1.15, 1)).toBe(1);
    expect(waterScale(1.53, 2)).toBe(1);
    expect(waterScale(0.1, 0.25)).toBe(0.25);
  });

  it('breathes the ripples from full to 75 % and back every 18 s', () => {
    expect(breathe(0)).toBeCloseTo(1);
    expect(breathe(9)).toBeCloseTo(0.75);
    expect(breathe(18)).toBeCloseTo(1);
  });

  it('slides each texture one tile per cycle and starts again without a jump', () => {
    for (const tex of [...OVERLAY, ...SCREEN]) {
      expect(slide(tex, 0)).toBe(0);
      expect(slide(tex, tex.s / 2)).toBeCloseTo(tex.tile / 2);
      // just before the loop it is a whole tile along: the same picture as the start
      expect(slide(tex, tex.s - 1e-6)).toBeCloseTo(tex.tile, 2);
      expect(slide(tex, tex.s * 3 + 1)).toBeCloseTo(slide(tex, 1));
    }
  });

  it('writes one shader per canvas: every bend, every texture, the mirror and only float literals', () => {
    for (const textures of [OVERLAY, SCREEN]) {
      const src = waterShader(textures);
      // bend i reads its mask from picture i / 3, colour channel i % 3
      expect(src.match(/m = m\d\.[rgb];/g)).toEqual(
        BENDS.map((_, i) => `m = m${Math.floor(i / 3)}.${'rgb'[i % 3]};`),
      );
      expect(src.match(/texture2D\(uTex\d, uv\)/g)!.length).toBe(BENDS.length * textures.length);
      expect(src).toContain(`uniform float uSlide[${textures.length}];`);
      expect(src).toContain('if (p.x >= 1080.0) o = water(vec2(2160.0 - p.x, p.y), o);');
      // GLSL ES 1.0 refuses `float c = 1;`: every number in a float spot is written with a point
      expect(src).not.toMatch(/float [cs] = -?\d+;/);
    }
    // flipped textures are turned upside down
    expect(waterShader(OVERLAY)).toContain('-1.0 * (-s * r.x + c * r.y)');
  });
});
