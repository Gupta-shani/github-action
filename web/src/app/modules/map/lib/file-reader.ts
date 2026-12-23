import { t } from '../../../core/i18n';
import type { PreviewFailure, PreviewRequest, PreviewResult } from './file-preview.types';

/** Files chosen together that belong together: one upload each. */
export interface UploadGroup {
  /** Shown to the user and used as the default name of the GIS file. */
  title: string;
  files: File[];
  size: number;
  /** Set when the group cannot be uploaded as it is (an unknown type, a Shapefile with parts missing). */
  problem?: string;
}

const SINGLE = ['zip', 'kml', 'kmz', 'geojson', 'json'];
/** What the file pickers of the GIS screens offer. */
export const ACCEPT = '.zip,.kml,.kmz,.geojson,.json,.shp,.shx,.dbf,.prj,.cpg';
const SHAPE_PARTS = ['shp', 'shx', 'dbf', 'prj', 'cpg', 'sbn', 'sbx', 'qpj', 'qmd'];
/** Above this size a file is uploaded without being drawn first: reading it would exhaust the browser's memory. */
export const PREVIEW_MAX_BYTES = 80 * 1024 * 1024;
const PREVIEW_MAX_FEATURES = 25_000;

export const formatBytes = (bytes: number | null): string => {
  if (bytes === null) return '-';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

const extension = (name: string) => name.toLowerCase().split('.').pop() ?? '';
const stem = (name: string) => name.replace(/\.[^.]+$/, '');
const title = (name: string) =>
  stem(name).replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) || 'GIS file';

/** Sorts a selection into uploads: every ZIP, KML, KMZ and GeoJSON on its own, the parts of each Shapefile together. */
export function groupFiles(files: File[]): UploadGroup[] {
  const groups: UploadGroup[] = [];
  const shapes = new Map<string, File[]>();
  for (const file of files) {
    const ext = extension(file.name);
    if (SINGLE.includes(ext)) {
      groups.push({ title: title(file.name), files: [file], size: file.size });
    } else if (SHAPE_PARTS.includes(ext)) {
      const key = stem(file.name).toLowerCase();
      shapes.set(key, [...(shapes.get(key) ?? []), file]);
    } else {
      groups.push({
        title: file.name,
        files: [file],
        size: file.size,
        problem: 'This file type is not supported. Choose a zipped Shapefile, KML, KMZ or GeoJSON',
      });
    }
  }
  for (const parts of shapes.values()) {
    const have = parts.map((file) => extension(file.name));
    const missing = ['shp', 'shx', 'dbf'].filter((ext) => !have.includes(ext));
    const main = parts.find((file) => extension(file.name) === 'shp') ?? parts[0]!;
    groups.push({
      title: title(main.name),
      files: parts.filter((file) =>
        ['shp', 'shx', 'dbf', 'prj', 'cpg'].includes(extension(file.name)),
      ),
      size: parts.reduce((sum, file) => sum + file.size, 0),
      ...(missing.length > 0
        ? {
            problem: t(
              'A Shapefile is several files. Select .shp, .shx, .dbf and .prj together (missing: {0})',
              missing.map((ext) => `.${ext}`).join(', '),
            ),
          }
        : {}),
    });
  }
  return groups;
}

/** Reads a group in a worker and returns what to draw. The promise never rejects: a failure is a result too. */
export async function readPreview(group: UploadGroup): Promise<PreviewResult | PreviewFailure> {
  const files = await Promise.all(
    group.files.map(async (file) => ({ name: file.name, data: await file.arrayBuffer() })),
  );
  const worker = new Worker(new URL('./file-preview.worker', import.meta.url), { type: 'module' });
  try {
    return await new Promise<PreviewResult | PreviewFailure>((resolve) => {
      worker.onmessage = (event: MessageEvent<PreviewResult | PreviewFailure>) =>
        resolve(event.data);
      worker.onerror = () =>
        resolve({ ok: false, message: 'The file could not be read in the browser' });
      const request: PreviewRequest = { files, maxFeatures: PREVIEW_MAX_FEATURES };
      worker.postMessage(
        request,
        files.map((file) => file.data),
      );
    });
  } finally {
    worker.terminate();
  }
}
