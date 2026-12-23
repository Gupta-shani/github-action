import type * as GeoJSON from 'geojson';
import { kml } from '@tmcw/togeojson';
import { DOMParser } from '@xmldom/xmldom';
import { strFromU8, unzipSync, zipSync } from 'fflate';
import shp from 'shpjs';
import type {
  PreviewFailure,
  PreviewLayer,
  PreviewRequest,
  PreviewResult,
} from './file-preview.types';

/**
 * Reads a GIS file inside the browser, off the main thread, so that it can be shown on the map before anything is
 * uploaded. What is read here is only a preview: the server reads the file again itself and trusts nothing from here.
 */
/** An error whose message is meant to be shown to the person who chose the file. */
class Readable extends Error {}

type Collection = GeoJSON.FeatureCollection & { fileName?: string };

const extension = (name: string) => name.toLowerCase().split('.').pop() ?? '';
const stem = (name: string) => name.replace(/\.[^.]+$/, '');

function fromKml(text: string, name: string): Collection {
  const document = new DOMParser().parseFromString(text, 'text/xml');
  if (
    !document.getElementsByTagName('kml').length &&
    !document.getElementsByTagName('Placemark').length
  ) {
    throw new Readable('This is not a KML document');
  }
  return { ...(kml(document as unknown as Parameters<typeof kml>[0]) as GeoJSON.FeatureCollection), fileName: name };
}

function fromGeoJson(text: string, name: string): Collection {
  const parsed = JSON.parse(text) as GeoJSON.GeoJSON;
  if (parsed.type === 'FeatureCollection') return { ...parsed, fileName: name };
  if (parsed.type === 'Feature')
    return { type: 'FeatureCollection', features: [parsed], fileName: name };
  if ('coordinates' in parsed || parsed.type === 'GeometryCollection') {
    return {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: {}, geometry: parsed }],
      fileName: name,
    };
  }
  throw new Readable('This is not a GeoJSON document');
}

function summarize(collection: Collection): PreviewLayer {
  const geometry = new Set<string>();
  const attributes = new Set<string>();
  for (const feature of collection.features) {
    if (feature.geometry) geometry.add(feature.geometry.type.replace('Multi', ''));
    for (const [key, value] of Object.entries(feature.properties ?? {})) {
      if (value !== null && value !== undefined && value !== '') attributes.add(key);
    }
  }
  return {
    name: collection.fileName ?? 'Layer',
    features: collection.features.length,
    geometry: [...geometry],
    attributes: [...attributes],
  };
}

async function read({ files, maxFeatures }: PreviewRequest): Promise<PreviewResult> {
  const warnings: string[] = [];
  let collections: Collection[];
  let format: PreviewResult['format'];
  let packed: PreviewResult['packed'];
  const first = files[0]!;
  const kind = extension(first.name);

  if (files.length > 1 || ['shp', 'dbf', 'shx', 'prj', 'cpg'].includes(kind)) {
    // The loose files of one Shapefile.
    const part = (ext: string) => files.find((file) => extension(file.name) === ext)?.data;
    const [shape, dbf, shx, prj, cpg] = ['shp', 'dbf', 'shx', 'prj', 'cpg'].map(part);
    const missing = [!shape && '.shp', !shx && '.shx', !dbf && '.dbf'].filter(Boolean);
    if (missing.length > 0) {
      throw new Readable(
        `A Shapefile needs its .shp, .shx and .dbf files together. Missing: ${missing.join(', ')}`,
      );
    }
    if (!prj)
      warnings.push('No .prj file: the coordinates are read as WGS 84 (longitude, latitude)');
    const decode = (data?: ArrayBuffer) => (data ? new TextDecoder().decode(data) : undefined);
    const parsed = (await shp({
      shp: shape!,
      dbf: dbf!,
      prj: decode(prj),
      cpg: decode(cpg),
    } as never)) as Collection;
    collections = [{ ...parsed, fileName: stem(first.name) }];
    format = 'Shapefile';
    packed = {
      name: `${stem(first.name)}.zip`,
      data: zipSync(
        Object.fromEntries(files.map((file) => [file.name, new Uint8Array(file.data)])),
        { level: 1 },
      ).buffer as ArrayBuffer,
    };
  } else if (kind === 'zip') {
    // Only the names are needed here: the filter sees every entry and lets none be unpacked.
    const names: string[] = [];
    unzipSync(new Uint8Array(first.data), {
      filter: (file) => {
        names.push(file.name);
        return false;
      },
    });
    const shapes = names.filter((name) => /\.shp$/i.test(name));
    if (shapes.length === 0) {
      throw new Readable('The ZIP holds no Shapefile (.shp)');
    }
    for (const shape of shapes) {
      if (!names.some((name) => name.toLowerCase() === `${shape.slice(0, -4)}.prj`.toLowerCase())) {
        warnings.push(
          `"${shape.split('/').pop()}" has no .prj file: its coordinates are read as WGS 84`,
        );
      }
    }
    const parsed = (await shp(first.data)) as Collection | Collection[];
    collections = Array.isArray(parsed) ? parsed : [parsed];
    format = 'Shapefile';
  } else if (kind === 'kmz') {
    const entries = unzipSync(new Uint8Array(first.data), {
      filter: (file) => /\.kml$/i.test(file.name),
    });
    const name = Object.keys(entries)[0];
    if (!name) throw new Readable('The KMZ file holds no KML document');
    collections = [fromKml(strFromU8(entries[name]!), stem(first.name))];
    format = 'KMZ';
  } else if (kind === 'kml') {
    collections = [fromKml(new TextDecoder().decode(first.data), stem(first.name))];
    format = 'KML';
  } else if (kind === 'geojson' || kind === 'json') {
    collections = [fromGeoJson(new TextDecoder().decode(first.data), stem(first.name))];
    format = 'GeoJSON';
  } else {
    throw new Readable(
      'This file type is not supported. Choose a zipped Shapefile, a KML, a KMZ or a GeoJSON file',
    );
  }

  const layers = collections.map(summarize).filter((layer) => layer.features > 0);
  const all = collections.flatMap((collection) =>
    collection.features.filter((feature) => feature.geometry),
  );
  if (all.length === 0) {
    throw new Readable('The file holds no features with a geometry');
  }
  const sample = all.length > maxFeatures ? all.slice(0, maxFeatures) : all;
  return {
    ok: true,
    format,
    layers,
    total: all.length,
    data: { type: 'FeatureCollection', features: sample },
    sampled: sample.length < all.length,
    warnings,
    ...(packed ? { packed } : {}),
  };
}

addEventListener('message', (event: MessageEvent<PreviewRequest>) => {
  read(event.data)
    .then((result) => postMessage(result, { transfer: result.packed ? [result.packed.data] : [] }))
    .catch((error: unknown) => {
      // Our own messages (ImportProblem-style, thrown above with `new Error`) are written for the user. Anything a
      // parsing library throws is not, so it is replaced by a sentence that says what to do.
      const failure: PreviewFailure = {
        ok: false,
        message:
          error instanceof Readable
            ? error.message
            : 'The file could not be read. It is damaged or not the kind of file its name says. Check that it opens in a GIS program',
      };
      postMessage(failure);
    });
});
