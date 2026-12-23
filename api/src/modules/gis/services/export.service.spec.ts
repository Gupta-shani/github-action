import { HttpStatus, type HttpException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  ExportService,
  excelProblem,
  exportBaseName,
} from './export.service.js';

describe('excelProblem', () => {
  it('allows a workbook within the row and cell limits', () => {
    expect(excelProblem(200_000, 5)).toBeNull();
    expect(excelProblem(10_000, 190)).toBeNull();
  });

  it('refuses too many rows, or too many cells for the memory it is built in, and points to CSV', () => {
    expect(excelProblem(200_001, 1)).toMatch(/2,00,000 rows.*CSV/);
    expect(excelProblem(20_000, 200)).toMatch(/cells.*CSV/);
  });
});

describe('exportBaseName', () => {
  it('keeps a safe file name that GDAL never reads as an option', () => {
    expect(exportBaseName('Plots of Zone 1')).toBe('Plots_of_Zone_1');
    expect(exportBaseName('-x')).toBe('x');
    expect(exportBaseName('..--name--')).toBe('name');
    expect(exportBaseName('योजना')).toBe('layer');
  });
});

describe('ExportService.redeem', () => {
  const ticket = JSON.stringify({
    kind: 'export',
    layerId: 1,
    format: 'csv',
    fileName: 'a.csv',
    columns: [],
    hidden: [],
    cap: 10,
    filters: [],
  });
  const id = (n: number) => String(n).padStart(43, 'a');

  const setup = () => {
    const store = new Map<string, string>();
    for (let n = 0; n < 6; n++) store.set(`download:${id(n)}`, ticket);
    const redis = {
      get: (key: string) => Promise.resolve(store.get(key) ?? null),
      getdel: (key: string) => {
        const value = store.get(key) ?? null;
        store.delete(key);
        return Promise.resolve(value);
      },
    };
    const config = { get: () => '/tmp' } as never;
    const service = new ExportService(
      {} as never,
      redis as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      config,
    );
    return { service, store };
  };

  it('refuses a fifth export while four run, without using up its link, and lets it through once one ends', async () => {
    const { service, store } = setup();
    const running = await Promise.all(
      [0, 1, 2, 3].map((n) => service.redeem(id(n))),
    );
    const refused = await service
      .redeem(id(4))
      .catch((error: HttpException) => error);
    expect((refused as HttpException).getStatus()).toBe(
      HttpStatus.TOO_MANY_REQUESTS,
    );
    expect(store.has(`download:${id(4)}`)).toBe(true);

    running[0]!.stream.destroy();
    await new Promise((resolve) => running[0]!.stream.once('close', resolve));
    await expect(service.redeem(id(4))).resolves.toMatchObject({
      fileName: 'a.csv',
    });
    expect(store.has(`download:${id(4)}`)).toBe(false);
  });

  it('answers an unknown link with not found', async () => {
    const { service } = setup();
    await expect(service.redeem('nope')).rejects.toThrow(/expired/);
  });
});
