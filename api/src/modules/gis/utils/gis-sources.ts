import { join } from 'node:path';
import type {
  GdalInput,
  GdalService,
  InputDriver,
  OgrLayerInfo,
} from '../services/gdal.service.js';
import { documentProblem, extractEntries, readHead } from './upload-file.js';

/** A problem with the file itself. Its message is shown to the person who uploaded it; anything else is only logged. */
export class ImportProblem extends Error {}

export interface Source extends GdalInput {
  /** The name people know the layer by (the file's own name inside a ZIP), not the name it was unpacked under. */
  name: string;
  info: OgrLayerInfo;
  assumeWgs84: boolean;
  /** A Shapefile can be read in ranges of feature numbers, several at a time. */
  ranged: boolean;
}

const SHAPE_PARTS = ['shp', 'shx', 'dbf', 'prj', 'cpg'];

/** The driver for a file by the extension it was given here (never the uploader's name). KML is read by LIBKML, KMZ too. */
const DRIVER: Record<string, InputDriver> = {
  shp: 'ESRI Shapefile',
  geojson: 'GeoJSON',
  kml: 'LIBKML',
  kmz: 'LIBKML',
};

const stem = (name: string): string =>
  (name.split('/').pop() ?? name).replace(/\.[^.]+$/, '');

/**
 * The layers of an uploaded file that hold features, ready to be read. The file is `input.<extension>` in `dir`, a
 * directory the GDAL tools can read. A zipped Shapefile is unpacked first (only its own parts, under names chosen here),
 * because an unpacked Shapefile can be read in ranges by several readers at once.
 */
export async function openSources(
  gdal: GdalService,
  upload: {
    dir: string;
    extension: string;
    entries: string[];
    fileName: string;
    format: string;
    maxUnpacked: number;
  },
  warnings: string[],
): Promise<Source[]> {
  const { dir, extension } = upload;
  const work = gdal.workPath(dir);
  const files: {
    path: string;
    name: string;
    ranged: boolean;
    driver: InputDriver;
  }[] = [];
  /** Unpacked KML and GeoJSON files, checked by their content as an upload of their own would be. */
  const documents: { path: string; name: string; kind: 'kml' | 'geojson' }[] =
    [];
  if (extension === 'zip') {
    const targets = new Map<string, string>();
    upload.entries.forEach((entry, index) => {
      const kind = entry.toLowerCase().split('.').pop()!;
      const as = kind === 'json' ? 'geojson' : kind;
      if (kind === 'shp') {
        const base = entry.slice(0, -4).toLowerCase();
        SHAPE_PARTS.forEach((part) =>
          targets.set(`${base}.${part}`, join(dir, `s${index}.${part}`)),
        );
      } else {
        targets.set(entry.toLowerCase(), join(dir, `s${index}.${as}`));
        documents.push({
          path: join(dir, `s${index}.${as}`),
          name: stem(entry),
          kind: as === 'kml' ? 'kml' : 'geojson',
        });
      }
      files.push({
        path: `${work}/s${index}.${as}`,
        name: stem(entry),
        ranged: kind === 'shp',
        driver: DRIVER[as]!,
      });
    });
    await extractEntries(
      join(dir, `input.${extension}`),
      targets,
      upload.maxUnpacked,
    );
    for (const document of documents) {
      const problem = documentProblem(
        (await readHead(document.path)).text,
        document.kind,
      );
      if (problem) {
        throw new ImportProblem(`"${document.name}" in the ZIP ${problem}`);
      }
    }
  } else {
    files.push({
      path: `${work}/input.${extension}`,
      name: stem(upload.fileName),
      ranged: false,
      driver: DRIVER[extension]!,
    });
  }

  const sources: Source[] = [];
  for (const file of files) {
    const layers = await gdal.info(file).catch(() => {
      throw new ImportProblem(
        `"${file.name}" could not be read. It is damaged or not a valid ${upload.format.toLowerCase()} file`,
      );
    });
    for (const info of layers) {
      if (info.featureCount <= 0) {
        continue;
      }
      if (info.name.startsWith('-')) {
        throw new ImportProblem(
          `The layer "${info.name.slice(0, 60)}" of "${file.name}" has a name starting with "-". Rename it and upload again`,
        );
      }
      // A Shapefile is one layer, known by its file name; a KML has its own layer (folder) names.
      const name = file.ranged || layers.length === 1 ? file.name : info.name;
      let assumeWgs84 = false;
      if (info.crs === null) {
        const [west, south, east, north] = info.extent ?? [NaN, NaN, NaN, NaN];
        if (!(west >= -180 && east <= 180 && south >= -90 && north <= 90)) {
          throw new ImportProblem(
            `"${name}" has no coordinate system (the .prj file is missing) and its coordinates are not longitude and latitude. Add the .prj file and upload again`,
          );
        }
        assumeWgs84 = true;
        warnings.push(
          `"${name}" has no coordinate system. It was read as WGS 84 (longitude, latitude)`,
        );
      }
      sources.push({
        path: file.path,
        driver: file.driver,
        name,
        info,
        assumeWgs84,
        ranged: file.ranged,
      });
    }
  }
  return sources;
}
