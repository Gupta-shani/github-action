import { describe, expect, it } from 'vitest';
import { GdalService, featuresArgs, gdalEnv } from './gdal.service.js';

const config = (values: Record<string, string>) =>
  ({ get: (key: string) => values[key] }) as never;

describe('featuresArgs', () => {
  it('names the input driver, so the file is never read as another format', () => {
    const args = featuresArgs(
      { path: '/work/x/input.kml', driver: 'LIBKML' },
      'Plots',
      false,
    );
    expect(args.slice(0, 2)).toEqual(['-if', 'LIBKML']);
    expect(args).toContain('/work/x/input.kml');
    expect(args[args.indexOf('/work/x/input.kml') + 1]).toBe('Plots');
  });

  it('reads a range of feature numbers and a file without a coordinate system as WGS 84', () => {
    const args = featuresArgs(
      { path: '/w/s0.shp', driver: 'ESRI Shapefile' },
      's0',
      true,
      { from: 10.7, to: 20 },
    );
    expect(args).toEqual(
      expect.arrayContaining([
        '-s_srs',
        'EPSG:4326',
        '-where',
        'FID >= 10 AND FID < 20',
      ]),
    );
  });

  it('reads every dimension and stops at a feature it cannot convert (nothing is left out)', () => {
    const args = featuresArgs(
      { path: '/w/a.geojson', driver: 'GeoJSON' },
      'a',
      false,
    );
    expect(args).not.toContain('-dim');
    expect(args).not.toContain('-skipfailures');
  });

  it('refuses a layer name that would be read as an option', () => {
    expect(() =>
      featuresArgs({ path: '/w/a.geojson', driver: 'GeoJSON' }, '-sql', false),
    ).toThrow(/Unsafe layer name/);
  });
});

describe('gdalEnv', () => {
  const env = {
    PATH: '/bin',
    HOME: '/app',
    GDAL_DATA: '/g',
    DB_APP_PASSWORD: 'secret',
    DB_AUTH_PASSWORD: 'secret',
    REDIS_HOST: 'x',
    DOCKER_HOST: 'unix:///d.sock',
  };

  it('gives a local tool only what GDAL needs, none of the API secrets', () => {
    expect(gdalEnv(false, env)).toEqual({
      PATH: '/bin',
      HOME: '/app',
      GDAL_DATA: '/g',
    });
  });

  it('gives the docker client only what it needs to reach docker', () => {
    expect(gdalEnv(true, env)).toEqual({
      PATH: '/bin',
      HOME: '/app',
      DOCKER_HOST: 'unix:///d.sock',
    });
  });
});

describe('GdalService commands', () => {
  it('runs the tool inside the container under a timeout, with the minimal environment', () => {
    const gdal = new GdalService(
      config({
        GDAL_RUNNER: 'docker',
        GDAL_CONTAINER: 'gdal-1',
        UPLOAD_TMP_DIR: '/up',
      }),
    );
    const command = gdal.featuresCommand(
      { path: gdal.workPath('/up/job'), driver: 'GeoJSON' },
      'a',
      false,
    );
    expect(command.file).toBe('docker');
    expect(command.args.slice(0, 7)).toEqual([
      'exec',
      'gdal-1',
      'timeout',
      '-k',
      '5',
      '900',
      'ogr2ogr',
    ]);
    expect(command.args).toContain('/work/job');
    expect(Object.keys(command.env)).not.toContain('DB_APP_PASSWORD');
  });

  it('runs the tool from the PATH with GDAL_RUNNER=local', () => {
    const gdal = new GdalService(
      config({
        GDAL_RUNNER: 'local',
        GDAL_CONTAINER: '',
        UPLOAD_TMP_DIR: '/up',
      }),
    );
    const command = gdal.featuresCommand(
      { path: gdal.workPath('/up/job/input.geojson'), driver: 'GeoJSON' },
      'a',
      false,
    );
    expect(command.file).toBe('ogr2ogr');
    expect(command.args.slice(0, 2)).toEqual(['-if', 'GeoJSON']);
    expect(command.args).toContain('/up/job/input.geojson');
  });
});
