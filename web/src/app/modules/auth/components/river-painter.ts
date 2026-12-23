/**
 * The moving water on the river of the sign-in photo, drawn with WebGL on two canvases: one blended with the photo as
 * `overlay` (ripples), one as `screen` (glints and foam).
 *
 * The river used to be 36 masked, blended boxes holding 90 sliding layers. The browser re-blended every box with the
 * photo on every frame; on an ordinary computer it dropped frames and the river blinked. Here one small shader draws
 * every bend, its textures, its soft mask and its mirrored copy in a single pass per canvas, and the browser blends just
 * the two canvases. Textures, tile sizes, speeds, directions and masks are the ones the CSS used.
 */

/** Where the canvases sit on the 1672 x 941 stage: the box round every bend and the mirrored bends right of x 1080. */
export const WATER_BOX = { x: 174, y: 295, w: 1498, h: 518 };
/** The photo right of x 1080 is the left side mirrored, so its river is too. */
const MIRROR_X = 1080;
/**
 * The box round the bends themselves (unmirrored). The nine bend masks (soft edge baked in) are cut to it and packed
 * three to a picture, one per colour channel: river-masks-0.png holds bends 0-2 in red, green, blue, and so on.
 */
const MASK_BOX = { x: 174, y: 295, w: 963, h: 518 };
/**
 * At most one canvas pixel per stage pixel: the photo (1672 x 941) and the water textures hold no finer detail, and
 * every extra pixel is shader work on every frame.
 */
const MAX_SCALE = 1;
/** Frames per second drawn: the water moves under one stage pixel per frame at 30. */
const FPS = 30;
/** The ripples breathe from full to 75 % and back every 18 seconds. */
const BREATHE_S = 18;

/** One bend: its box on the stage, the side of the square the textures cover, and the bend's direction (degrees). */
export interface Bend {
  x: number;
  y: number;
  bw: number;
  bh: number;
  d: number;
  r: number;
}

export const BENDS: readonly Bend[] = [
  { x: 867, y: 295, bw: 170, bh: 129, d: 218, r: -150.8 },
  { x: 888, y: 309, bw: 249, bh: 217, d: 335, r: -134.1 },
  { x: 848, y: 369, bw: 288, bh: 200, d: 355, r: -27.9 },
  { x: 710, y: 447, bw: 304, bh: 176, d: 356, r: -18.5 },
  { x: 570, y: 495, bw: 306, bh: 164, d: 352, r: -15.9 },
  { x: 432, y: 544, bw: 303, bh: 162, d: 348, r: -18 },
  { x: 302, y: 584, bw: 293, bh: 187, d: 352, r: -26 },
  { x: 190, y: 651, bw: 271, bh: 158, d: 318, r: -18.4 },
  { x: 174, y: 705, bw: 150, bh: 108, d: 189, r: -10 },
];

/** A water texture sliding along each bend: picture, tile width on the stage (height is half), seconds per tile. */
export interface Texture {
  src: string;
  tile: number;
  s: number;
  flip?: boolean;
  alpha?: number;
}

const RIPPLE = 'auth-art/water-ripple.png';
const GLINT = 'auth-art/water-glint.png';
const FOAM = 'auth-art/water-foam.png';

export const OVERLAY: readonly Texture[] = [
  { src: RIPPLE, tile: 640, s: 26.6 },
  { src: RIPPLE, tile: 960, s: 44, flip: true, alpha: 0.9 },
];
export const SCREEN: readonly Texture[] = [
  { src: GLINT, tile: 440, s: 17.4 },
  { src: GLINT, tile: 700, s: 29.9, flip: true },
  { src: FOAM, tile: 560, s: 22 },
];

/** Canvas pixels per stage pixel: as sharp as the screen shows the photo, never above MAX_SCALE. */
export function waterScale(cover: number, dpr: number): number {
  return Math.min(MAX_SCALE, Math.max(0.25, cover * dpr));
}

/** How strong the ripples are at second t: 1 at the start, 0.75 half way, smooth like the old ease-in-out. */
export function breathe(t: number): number {
  return 0.875 + 0.125 * Math.cos((2 * Math.PI * t) / BREATHE_S);
}

/** How far (stage pixels) a texture has slid at second t: one tile per cycle, then it starts again seamlessly. */
export function slide(tex: Texture, t: number): number {
  return ((t / tex.s) % 1) * tex.tile;
}

/** A GLSL float literal (GLSL ES 1.0 has no int to float conversion). */
const f = (n: number) => (Number.isInteger(n) ? `${n}.0` : `${n}`);

/**
 * The fragment shader for one canvas. For a stage point it adds, bend by bend, the bend's textures stacked like the
 * CSS layers, cut by the bend's mask; right of x 1080 it adds the mirrored bends too. Each texture point is found by
 * undoing the CSS placement: a (d + tile) x d square centred half a tile right of the box's centre, turned by the
 * bend's angle, flipped upside down for flipped textures, and slid `slide` pixels left along the bend.
 */
export function waterShader(textures: readonly Texture[]): string {
  const bend = (b: Bend, i: number) => {
    const rad = (b.r * Math.PI) / 180;
    const layers = textures
      .map((tex, j) => {
        const fl = tex.flip ? -1 : 1;
        return `
    {
      vec2 r = q - vec2(${f(tex.tile / 2)}, 0.0);
      vec2 w = vec2(c * r.x + s * r.y, ${f(fl)} * (-s * r.x + c * r.y));
      vec2 uv = vec2((w.x + ${f((b.d + tex.tile) / 2)} + uSlide[${j}]) / ${f(tex.tile)}, (w.y + ${f(b.d / 2)}) / ${f(tex.tile / 2)});
      vec4 t = texture2D(uTex${j}, uv) * ${f(tex.alpha ?? 1)};
      g = t + g * (1.0 - t.a);
    }`;
      })
      .join('');
    return `
  m = m${Math.floor(i / 3)}.${'rgb'[i % 3]};
  if (m > 0.0) {
    vec2 q = p - vec2(${f(b.x + b.bw / 2)}, ${f(b.y + b.bh / 2)});
    float c = ${f(Math.cos(rad))};
    float s = ${f(Math.sin(rad))};
    vec4 g = vec4(0.0);${layers}
    o = g * m * uAlpha + o * (1.0 - g.a * m * uAlpha);
  }`;
  };
  return `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D uMask0;
uniform sampler2D uMask1;
uniform sampler2D uMask2;
${textures.map((_, j) => `uniform sampler2D uTex${j};`).join('\n')}
uniform float uSlide[${textures.length}];
uniform float uAlpha;
uniform float uScale;
uniform vec2 uSize;

vec4 water(vec2 p, vec4 o) {
  vec2 mp = (p - vec2(${f(MASK_BOX.x)}, ${f(MASK_BOX.y)})) / vec2(${f(MASK_BOX.w)}, ${f(MASK_BOX.h)});
  if (mp.x < 0.0 || mp.y < 0.0 || mp.x > 1.0 || mp.y > 1.0) return o;
  // the nine masks, read once: three pictures, one bend per colour channel
  vec3 m0 = texture2D(uMask0, mp).rgb;
  vec3 m1 = texture2D(uMask1, mp).rgb;
  vec3 m2 = texture2D(uMask2, mp).rgb;
  // most of the box is not river: nothing to add
  if (dot(m0 + m1 + m2, vec3(1.0)) <= 0.0) return o;
  float m;${BENDS.map(bend).join('')}
  return o;
}

void main() {
  vec2 p = vec2(${f(WATER_BOX.x)}, ${f(WATER_BOX.y)}) + vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y) / uScale;
  vec4 o = water(p, vec4(0.0));
  if (p.x >= ${f(MIRROR_X)}) o = water(vec2(${f(2 * MIRROR_X)} - p.x, p.y), o);
  gl_FragColor = o;
}`;
}

const VERTEX = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

const load = (src: string): Promise<HTMLImageElement> => {
  const img = new Image();
  img.src = src;
  return img.decode().then(() => img);
};

/** One canvas: its WebGL context, shader and the uniforms set every frame. */
class WaterLayer {
  private readonly slides: WebGLUniformLocation | null;
  private readonly alpha: WebGLUniformLocation | null;
  private readonly scale: WebGLUniformLocation | null;
  private readonly size: WebGLUniformLocation | null;

  private constructor(
    private readonly gl: WebGLRenderingContext,
    private readonly textures: readonly Texture[],
    program: WebGLProgram,
  ) {
    this.slides = gl.getUniformLocation(program, 'uSlide');
    this.alpha = gl.getUniformLocation(program, 'uAlpha');
    this.scale = gl.getUniformLocation(program, 'uScale');
    this.size = gl.getUniformLocation(program, 'uSize');
  }

  static create(
    canvas: HTMLCanvasElement,
    textures: readonly Texture[],
    pictures: Map<string, HTMLImageElement>,
    masks: HTMLImageElement[],
  ): WaterLayer | null {
    const gl = canvas.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
    });
    if (!gl) return null;
    const shader = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
    };
    const vs = shader(gl.VERTEX_SHADER, VERTEX);
    const fs = shader(gl.FRAGMENT_SHADER, waterShader(textures));
    if (!vs || !fs) return null;
    const program = gl.createProgram()!;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);

    // one triangle that covers the canvas
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const pos = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(pos);
    gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);

    // textures are kept premultiplied so filtering and stacking match the browser's own compositing
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    // mask values are used as they are in the file, never colour-corrected
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    let unit = 0;
    const bind = (name: string, wrap: number) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
      gl.uniform1i(gl.getUniformLocation(program, name), unit++);
    };
    masks.forEach((img, i) => {
      bind(`uMask${i}`, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
    });
    // the texture pictures are 512 x 256 (powers of two), so WebGL 1 can repeat them
    textures.forEach((tex, j) => {
      bind(`uTex${j}`, gl.REPEAT);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pictures.get(tex.src)!);
    });
    return new WaterLayer(gl, textures, program);
  }

  draw(t: number, alpha: number, scale: number): void {
    const gl = this.gl;
    if (gl.isContextLost()) return;
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
    gl.uniform1fv(
      this.slides,
      this.textures.map((tex) => slide(tex, t)),
    );
    gl.uniform1f(this.alpha, alpha);
    gl.uniform1f(this.scale, scale);
    gl.uniform2f(this.size, gl.canvas.width, gl.canvas.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

export class RiverPainter {
  private overlayLayer: WaterLayer | null = null;
  private screenLayer: WaterLayer | null = null;
  private scale = 0;
  private raf = 0;
  private origin = 0;
  private lastDraw = -Infinity;

  constructor(
    private readonly overlay: HTMLCanvasElement,
    private readonly screen: HTMLCanvasElement,
  ) {}

  /** Loads the textures and masks; resolves false when the browser cannot draw them (the photo's river then shows bare). */
  async load(): Promise<boolean> {
    // WebGL is in every current browser; not in the unit tests' jsdom
    if (typeof WebGLRenderingContext === 'undefined') return false;
    try {
      const sources = [RIPPLE, GLINT, FOAM];
      const [pictures, masks] = await Promise.all([
        Promise.all(sources.map(load)),
        Promise.all([0, 1, 2].map((k) => load(`auth-art/river-masks-${k}.png`))),
      ]);
      const bySrc = new Map(sources.map((src, i) => [src, pictures[i]]));
      this.overlayLayer = WaterLayer.create(this.overlay, OVERLAY, bySrc, masks);
      this.screenLayer = WaterLayer.create(this.screen, SCREEN, bySrc, masks);
      return !!this.overlayLayer && !!this.screenLayer;
    } catch {
      return false;
    }
  }

  /** Sets canvas pixels per stage pixel (window size or zoom changed) and redraws the current frame. */
  resize(scale: number): void {
    if (scale === this.scale) return;
    this.scale = scale;
    for (const c of [this.overlay, this.screen]) {
      c.width = Math.round(WATER_BOX.w * scale);
      c.height = Math.round(WATER_BOX.h * scale);
    }
    this.draw();
  }

  /** Moves the water, about 30 frames a second, until stop(). */
  play(): void {
    if (this.raf || !this.overlayLayer) return;
    if (!this.origin) this.origin = performance.now();
    const tick = (now: number) => {
      this.raf = requestAnimationFrame(tick);
      if (now - this.lastDraw < 1000 / FPS - 2) return;
      this.lastDraw = now;
      this.draw();
    };
    this.raf = requestAnimationFrame(tick);
  }

  /** Holds the water still where it is (or at its first frame if it never moved). */
  stop(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.draw();
  }

  private draw(): void {
    if (!this.scale) return;
    const t = this.origin ? (performance.now() - this.origin) / 1000 : 0;
    this.overlayLayer?.draw(t, breathe(t), this.scale);
    this.screenLayer?.draw(t, 1, this.scale);
  }
}
