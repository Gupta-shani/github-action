import type { Hit } from './map-engine';

/** A rendered map feature, as far as a click needs it. */
export interface RenderedFeature {
  id?: string | number;
  layer: { id: string };
}

/**
 * The file features of the rendered ones, each once, in the order given: callers pass what is exactly under the pointer
 * first, so a click near a plot's edge picks that plot and not its neighbour.
 */
export function hitsOf(features: RenderedFeature[]): Hit[] {
  const hits: Hit[] = [];
  for (const feature of features) {
    const layerId = Number(/^gis-(\d+)-/.exec(feature.layer.id)?.[1]);
    const featureId = Number(feature.id);
    if (
      Number.isFinite(layerId) &&
      Number.isFinite(featureId) &&
      !hits.some((hit) => hit.layerId === layerId && hit.featureId === featureId)
    ) {
      hits.push({ layerId, featureId });
    }
  }
  return hits;
}
