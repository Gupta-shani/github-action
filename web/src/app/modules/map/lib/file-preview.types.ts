import type * as GeoJSON from 'geojson';

/** One thing to upload: a ZIP, a KML/KMZ, a GeoJSON, or the loose files of one Shapefile (packed into a ZIP for the upload). */
export interface PreviewRequest {
  files: { name: string; data: ArrayBuffer }[];
  /** Above this many features only a sample is drawn. The whole file is still uploaded. */
  maxFeatures: number;
}

export interface PreviewLayer {
  name: string;
  features: number;
  geometry: string[];
  attributes: string[];
}

export interface PreviewResult {
  ok: true;
  format: 'Shapefile' | 'KML' | 'KMZ' | 'GeoJSON';
  layers: PreviewLayer[];
  total: number;
  /** What the map shows: every feature, or the first maxFeatures of them. */
  data: GeoJSON.FeatureCollection;
  sampled: boolean;
  warnings: string[];
  /** Set when loose Shapefile parts were packed: this ZIP is what gets uploaded. */
  packed?: { name: string; data: ArrayBuffer };
}

export interface PreviewFailure {
  ok: false;
  message: string;
}
