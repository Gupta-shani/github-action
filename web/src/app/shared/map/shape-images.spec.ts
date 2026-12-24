import type { Map as MapLibreMap } from 'maplibre-gl';
import { drawShapesOnDemand } from './shape-images';

describe('drawShapesOnDemand', () => {
  let missing: (event: { id: string }) => void;
  let added: string[];
  let map: MapLibreMap;

  beforeEach(() => {
    added = [];
    map = {
      on: (_: string, handler: typeof missing) => (missing = handler),
      hasImage: (id: string) => id === 'shape-square',
      addImage: (id: string, _image: unknown, options: { sdf: boolean }) =>
        added.push(`${id}:${options.sdf}`),
    } as unknown as MapLibreMap;
    // jsdom has no canvas: a blank one is enough to see the image being made.
    const draw = () => undefined;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      scale: draw,
      beginPath: draw,
      arc: draw,
      moveTo: draw,
      lineTo: draw,
      rect: draw,
      closePath: draw,
      fill: draw,
      getImageData: (_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4),
      }),
    } as unknown as CanvasRenderingContext2D);
    vi.stubGlobal(
      'ImageData',
      class {
        readonly data: Uint8ClampedArray;
        constructor(width: number, height: number) {
          this.data = new Uint8ClampedArray(width * height * 4);
        }
      },
    );
    drawShapesOnDemand(map);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('draws a known shape as a signed distance field when the map first asks for it', () => {
    missing({ id: 'shape-star' });
    expect(added).toEqual(['shape-star:true']);
  });

  it('leaves other images, unknown shapes and shapes already drawn alone', () => {
    missing({ id: 'basemap-logo' });
    missing({ id: 'shape-hexagon' });
    missing({ id: 'shape-square' });
    expect(added).toEqual([]);
  });
});
