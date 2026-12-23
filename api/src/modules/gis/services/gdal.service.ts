import { execFile } from 'node:child_process';
import { relative } from 'node:path';
import { promisify } from 'node:util';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/env.js';

const run = promisify(execFile);

export interface OgrLayerInfo {
  name: string;
  featureCount: number;
  fields: { name: string; type: string }[];
  /** EPSG code, "custom" when there is a coordinate system without one, null when the file declares none. */
  crs: string | null;
  extent: [number, number, number, number] | null;
}

/** The GDAL driver an upload is read with. It is named on every read, so no file is ever taken for another format (a VRT). */
export type InputDriver = 'ESRI Shapefile' | 'GeoJSON' | 'LIBKML';

/** What a GDAL tool reads: the file, its driver, and (for features) the layer. */
export interface GdalInput {
  path: string;
  driver: InputDriver;
}

export interface GdalCommand {
  file: string;
  args: string[];
  env: Record<string, string>;
}

const TIMEOUT_MS = 15 * 60 * 1000;

/** The only variables a GDAL tool (or the docker client that runs it) is given: nothing of the API's own settings. */
const LOCAL_ENV = [
  'PATH',
  'HOME',
  'TMPDIR',
  'LANG',
  'LC_ALL',
  'GDAL_DATA',
  'PROJ_DATA',
  'PROJ_LIB',
  'LD_LIBRARY_PATH',
  'LD_PRELOAD',
];
const DOCKER_ENV = [
  'PATH',
  'HOME',
  'XDG_RUNTIME_DIR',
  'DOCKER_HOST',
  'DOCKER_CONFIG',
  'DOCKER_CONTEXT',
  'DOCKER_CERT_PATH',
  'DOCKER_TLS_VERIFY',
];

export function gdalEnv(
  docker: boolean,
  from: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of docker ? DOCKER_ENV : LOCAL_ENV) {
    const value = from[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

/**
 * The arguments that read one layer of an upload (or the features numbered from..to of it) as GeoJSON lines in WGS 84,
 * with every dimension the file has (heights kept). A feature GDAL cannot convert stops the reading with its error: the
 * file is refused, never imported with features missing.
 */
export function featuresArgs(
  input: GdalInput,
  layer: string,
  assumeWgs84: boolean,
  range?: { from: number; to: number },
): string[] {
  // A layer name is a positional argument: one starting with "-" would be read as an option.
  if (layer.startsWith('-')) {
    throw new Error(`Unsafe layer name "${layer.slice(0, 60)}"`);
  }
  return [
    '-if',
    input.driver,
    '-f',
    'GeoJSONSeq',
    '/vsistdout/',
    input.path,
    layer,
    ...(assumeWgs84 ? ['-s_srs', 'EPSG:4326'] : []),
    '-t_srs',
    'EPSG:4326',
    '-lco',
    'RS=NO',
    ...(range
      ? [
          '-where',
          `FID >= ${Math.trunc(range.from)} AND FID < ${Math.trunc(range.to)}`,
        ]
      : []),
  ];
}

/**
 * Runs the GDAL tools on uploaded files. The files are untrusted, so the tools get nothing else: with GDAL_RUNNER=docker
 * they run inside a standing container (docker-compose service "gdal") that has no network, a read-only root, no
 * capabilities, a memory and process limit, and sees only the upload work directory. A standing container, because
 * starting one per file cost almost a second each time. Arguments are passed as a list (execFile / spawn): there is no
 * shell to inject into. GDAL_RUNNER=local runs the same tools from the PATH (for an image that already contains GDAL).
 * Either way the tool gets a minimal environment, and every read of an upload names its driver (-if).
 */
@Injectable()
export class GdalService {
  private readonly docker: boolean;
  private readonly container: string;
  private readonly root: string;
  private readonly env: Record<string, string>;

  constructor(config: ConfigService<Env, true>) {
    this.docker = config.get('GDAL_RUNNER', { infer: true }) === 'docker';
    this.container = config.get('GDAL_CONTAINER', { infer: true });
    this.root = config.get('UPLOAD_TMP_DIR', { infer: true });
    this.env = gdalEnv(this.docker);
  }

  /** The path of a job's work directory as the tool sees it (the upload work directory is mounted at /work). */
  workPath(dir: string): string {
    return this.docker ? `/work/${relative(this.root, dir)}` : dir;
  }

  /** The layers of a source: names, feature counts, fields, coordinate system and extent. Reads no features. */
  async info(input: GdalInput): Promise<OgrLayerInfo[]> {
    const { file, args, env } = this.command('ogrinfo', [
      '-if',
      input.driver,
      '-json',
      '-so',
      '-al',
      '-ro',
      input.path,
    ]);
    const { stdout } = await run(file, args, {
      env,
      timeout: TIMEOUT_MS,
      maxBuffer: 64 * 1024 * 1024,
    });
    const parsed = JSON.parse(stdout) as {
      layers?: {
        name: string;
        featureCount?: number;
        fields?: { name: string; type: string }[];
        geometryFields?: {
          extent?: number[];
          coordinateSystem?: {
            projjson?: { id?: { authority?: string; code?: number } };
          } | null;
        }[];
      }[];
    };
    return (parsed.layers ?? []).map((layer) => {
      const geometry = layer.geometryFields?.[0];
      const id = geometry?.coordinateSystem?.projjson?.id;
      const extent = geometry?.extent;
      return {
        name: layer.name,
        featureCount: layer.featureCount ?? 0,
        fields: (layer.fields ?? []).map(({ name, type }) => ({ name, type })),
        crs: !geometry?.coordinateSystem
          ? null
          : id?.authority && id.code
            ? `${id.authority}:${id.code}`
            : 'custom',
        extent:
          extent?.length === 4 && extent.every(Number.isFinite)
            ? (extent as [number, number, number, number])
            : null,
      };
    });
  }

  /**
   * One layer (or, with `range`, the features numbered from..to of it) as newline-delimited GeoJSON in WGS 84 on the
   * standard output of the command returned here (a reader thread runs it). Several ranges of a large Shapefile are
   * read at the same time.
   */
  featuresCommand(
    input: GdalInput,
    layer: string,
    assumeWgs84: boolean,
    range?: { from: number; to: number },
  ): GdalCommand {
    return this.command(
      'ogr2ogr',
      featuresArgs(input, layer, assumeWgs84, range),
    );
  }

  /** Converts a file in a work directory to another format in the same directory (for exports). */
  async convert(args: string[]): Promise<void> {
    const { file, args: argv, env } = this.command('ogr2ogr', args);
    await run(file, argv, {
      env,
      timeout: TIMEOUT_MS,
      maxBuffer: 16 * 1024 * 1024,
    });
  }

  private command(tool: string, args: string[]): GdalCommand {
    // `timeout` runs inside the container too: stopping the docker client alone would leave the tool running there.
    return this.docker
      ? {
          file: 'docker',
          args: [
            'exec',
            this.container,
            'timeout',
            '-k',
            '5',
            String(TIMEOUT_MS / 1000),
            tool,
            ...args,
          ],
          env: this.env,
        }
      : { file: tool, args, env: this.env };
  }
}
