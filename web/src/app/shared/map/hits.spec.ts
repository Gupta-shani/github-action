import { hitsOf } from './hits';

const fill = (layerId: number, id: number) => ({ id, layer: { id: `gis-${layerId}-fill` } });

describe('hitsOf', () => {
  it('keeps the order given, so the plot under the pointer comes before a neighbour within the tolerance', () => {
    // Under the pointer: plot 1305; the tolerance box also finds the road 1936 beside it, and 1305 again.
    expect(hitsOf([fill(81, 1305), fill(81, 1936), fill(81, 1305)])).toEqual([
      { layerId: 81, featureId: 1305 },
      { layerId: 81, featureId: 1936 },
    ]);
  });

  it('lists a feature once even when its fill and line are both hit', () => {
    expect(hitsOf([fill(5, 7), { id: 7, layer: { id: 'gis-5-line' } }])).toEqual([
      { layerId: 5, featureId: 7 },
    ]);
  });

  it('leaves out what is not a file feature: other layers, features without an id', () => {
    expect(hitsOf([{ id: 3, layer: { id: 'measure' } }, { layer: { id: 'gis-5-fill' } }])).toEqual(
      [],
    );
  });
});
