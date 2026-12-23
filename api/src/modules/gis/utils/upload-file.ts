import { createWriteStream } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { BadRequestException } from '@nestjs/common';
import yauzl from 'yauzl';

export type SourceFormat = 'SHAPEFILE' | 'KML' | 'KMZ' | 'GEOJSON';

export interface CheckedUpload {
  format: SourceFormat;
  /** The extension the file is stored and read with: chosen here from the content, never taken from the user's name. */
  extension: 'zip' | 'kml' | 'kmz' | 'geojson';
  /** For a ZIP: the files inside that hold map data (each becomes one or more layers). */
  entries: string[];
}

const MAX_ZIP_ENTRIES = 2000;
const DATA_ENTRY = /\.(shp|kml|geojson|json)$/i;
/** An archive may unpack to this many times its own size, and never less than the floor (a small zipped Shapefile). */
const UNPACK_RATIO = 100;
const UNPACK_FLOOR = 50 * 1024 * 1024;

/** How much a ZIP of this size may unpack to: a "ZIP bomb" far beyond its weight is refused long before the hard cap. */
export const unpackLimit = (
  compressedBytes: number,
  maxBytes: number,
): number =>
  Math.min(maxBytes, Math.max(UNPACK_FLOOR, compressedBytes * UNPACK_RATIO));

/** What macOS adds to a ZIP it makes (__MACOSX/ and ._ resource forks): not data, so passed over. */
const macJunk = (name: string): boolean =>
  name.startsWith('__MACOSX/') || /(^|\/)\._/.test(name);

/** An XML declaration, processing instruction or comment before the root element. (A DOCTYPE is not skipped: KML has none.) */
const XML_PROLOG = /^(<\?[\s\S]*?\?>|<!--[\s\S]*?-->)\s*/;

/** The first 4 KB of a file as text: enough to tell what kind of document it is. */
export async function readHead(
  path: string,
): Promise<{ bytes: Buffer; text: string }> {
  const handle = await open(path, 'r');
  try {
    const head = Buffer.alloc(4096);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    const bytes = head.subarray(0, bytesRead);
    return {
      bytes,
      text: bytes
        .toString('utf8')
        .replace(/^\uFEFF/, '')
        .trimStart(),
    };
  } finally {
    await handle.close();
  }
}

/**
 * Why the start of a document is not plain KML or GeoJSON (null when it is). GDAL is told the format anyway; this also
 * keeps out a GDAL VRT document or any other XML under a .kml name: after the XML declaration and comments, the root
 * element must be <kml>.
 */
export function documentProblem(
  text: string,
  kind: 'kml' | 'geojson',
): string | null {
  if (kind === 'geojson') {
    return text.startsWith('{') ? null : 'is not a GeoJSON document';
  }
  if (/<OGRVRTDataSource/i.test(text)) {
    return 'is not a KML document';
  }
  let rest = text;
  let prolog: RegExpExecArray | null;
  while ((prolog = XML_PROLOG.exec(rest))) {
    rest = rest.slice(prolog[0].length);
  }
  return /^<([A-Za-z_][\w.-]*:)?kml[\s>/]/.test(rest)
    ? null
    : 'is not a KML document';
}

const refuse = (message: string): never => {
  throw new BadRequestException(message);
};

interface ZipListing {
  names: string[];
  uncompressed: number;
}

function listZip(path: string): Promise<ZipListing> {
  return new Promise((resolve, reject) => {
    yauzl.open(path, { lazyEntries: true, autoClose: true }, (error, zip) => {
      if (error || !zip) {
        reject(
          new BadRequestException(
            'The ZIP file is damaged and could not be read',
          ),
        );
        return;
      }
      const names: string[] = [];
      let uncompressed = 0;
      let count = 0;
      zip.on('entry', (entry: yauzl.Entry) => {
        if (!macJunk(entry.fileName)) {
          names.push(entry.fileName);
          uncompressed += entry.uncompressedSize;
        }
        if (++count > MAX_ZIP_ENTRIES) {
          zip.close();
          reject(
            new BadRequestException(
              `The ZIP holds more than ${MAX_ZIP_ENTRIES} files`,
            ),
          );
          return;
        }
        zip.readEntry();
      });
      zip.on('end', () => resolve({ names, uncompressed }));
      zip.on('error', () =>
        reject(
          new BadRequestException(
            'The ZIP file is damaged and could not be read',
          ),
        ),
      );
      zip.readEntry();
    });
  });
}

/** A name inside a ZIP that stays inside it: no absolute path, no "..", no backslash, no control character. */
const safeEntry = (name: string): boolean =>
  !name.startsWith('/') &&
  !name.includes('\\') &&
  !/[\u0000-\u001f]/.test(name) &&
  !name.split('/').includes('..');

/**
 * Decides what an uploaded file is from its content (the name only has to agree), and refuses what the importer must not
 * be given: a ZIP that unpacks to far more than it weighs (a "ZIP bomb"), names that leave the archive, a shapefile
 * without its .dbf or .shx.
 */
export async function checkUpload(
  path: string,
  fileName: string,
  maxUncompressedBytes: number,
): Promise<CheckedUpload> {
  const ext = fileName.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';
  const { bytes: start, text: textStart } = await readHead(path);

  if (start.length >= 4 && start.readUInt32LE(0) === 0x04034b50) {
    if (ext !== 'zip' && ext !== 'kmz') {
      refuse('This is a ZIP archive: name it .zip (zipped Shapefile) or .kmz');
    }
    const { names, uncompressed } = await listZip(path);
    if (
      uncompressed > unpackLimit((await stat(path)).size, maxUncompressedBytes)
    ) {
      refuse('The archive unpacks to more data than this portal accepts');
    }
    if (!names.every(safeEntry)) {
      refuse('The archive holds a file with an unsafe name');
    }
    if (ext === 'kmz') {
      if (!names.some((name) => /\.kml$/i.test(name))) {
        refuse('The KMZ file holds no KML document');
      }
      return { format: 'KMZ', extension: 'kmz', entries: [] };
    }
    const lower = new Set(names.map((name) => name.toLowerCase()));
    const entries = names.filter(
      (name) => DATA_ENTRY.test(name) && !name.endsWith('/'),
    );
    const shapes = entries.filter((name) => /\.shp$/i.test(name));
    for (const shape of shapes) {
      const stem = shape.slice(0, -4).toLowerCase();
      const missing = ['.shx', '.dbf'].filter(
        (part) => !lower.has(stem + part),
      );
      if (missing.length > 0) {
        refuse(
          `The Shapefile "${shape.split('/').pop()}" is incomplete: ${missing.join(' and ')} missing from the ZIP`,
        );
      }
    }
    if (entries.length === 0) {
      refuse('The ZIP holds no Shapefile (.shp), KML or GeoJSON file');
    }
    // A zipped Shapefile is the usual case; a ZIP of KML or GeoJSON files is read the same way.
    return {
      format:
        shapes.length > 0
          ? 'SHAPEFILE'
          : /\.kml$/i.test(entries[0]!)
            ? 'KML'
            : 'GEOJSON',
      extension: 'zip',
      entries,
    };
  }

  if (textStart.startsWith('<')) {
    if (documentProblem(textStart, 'kml')) {
      refuse('This XML file is not a KML document');
    }
    if (ext !== 'kml') {
      refuse('This is a KML document: name it .kml');
    }
    return { format: 'KML', extension: 'kml', entries: [] };
  }

  if (textStart.startsWith('{')) {
    if (ext !== 'geojson' && ext !== 'json') {
      refuse('This is a GeoJSON document: name it .geojson');
    }
    return { format: 'GEOJSON', extension: 'geojson', entries: [] };
  }

  if (ext === 'shp' || ext === 'dbf' || ext === 'shx' || ext === 'prj') {
    return refuse(
      'A Shapefile is several files (.shp, .shx, .dbf, .prj): select them together or upload them as one ZIP',
    );
  }
  return refuse(
    'This file type is not supported. Upload a zipped Shapefile, a KML, a KMZ or a GeoJSON file',
  );
}

/**
 * Unpacks chosen entries of a ZIP to chosen places. The caller names both sides, so nothing in the archive decides
 * where a file lands; what is written in total is bounded (by `maxBytes` and by the archive's own size, see unpackLimit),
 * whatever the archive claims about its sizes. `targets` maps a lower-cased entry name to the path to write. Returns the
 * entry names that were found.
 */
export async function extractEntries(
  zipPath: string,
  targets: Map<string, string>,
  maxBytes: number,
): Promise<string[]> {
  const limit = unpackLimit((await stat(zipPath)).size, maxBytes);
  return new Promise((resolve, reject) => {
    yauzl.open(
      zipPath,
      { lazyEntries: true, autoClose: true },
      (error, zip) => {
        if (error || !zip) {
          reject(
            new BadRequestException(
              'The ZIP file is damaged and could not be read',
            ),
          );
          return;
        }
        const found: string[] = [];
        let written = 0;
        const fail = (problem: unknown) => {
          zip.close();
          reject(
            problem instanceof Error ? problem : new Error(String(problem)),
          );
        };
        zip.on('entry', (entry: yauzl.Entry) => {
          const target = targets.get(entry.fileName.toLowerCase());
          if (!target) {
            zip.readEntry();
            return;
          }
          zip.openReadStream(entry, (streamError, stream) => {
            if (streamError || !stream) {
              fail(
                new BadRequestException(
                  'The ZIP file is damaged and could not be read',
                ),
              );
              return;
            }
            const meter = new Transform({
              transform(chunk: Buffer, _encoding, done) {
                written += chunk.length;
                done(
                  written > limit
                    ? new BadRequestException(
                        'The archive unpacks to more data than this portal accepts',
                      )
                    : null,
                  chunk,
                );
              },
            });
            pipeline(stream, meter, createWriteStream(target, { mode: 0o600 }))
              .then(() => {
                found.push(entry.fileName);
                zip.readEntry();
              })
              .catch(fail);
          });
        });
        zip.on('end', () => resolve(found));
        zip.on('error', fail);
        zip.readEntry();
      },
    );
  });
}
