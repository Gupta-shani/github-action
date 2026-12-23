import ExcelJS from 'exceljs';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { Tx } from '../auth/services/auth-audit.service.js';
import { buildXlsx } from './xlsx.js';

type Row = { no: string; keys: string[] };

const photo = () =>
  sharp({
    create: { width: 800, height: 400, channels: 3, background: '#3a7' },
  })
    .jpeg()
    .toBuffer();

async function build(
  rows: Row[],
  read: (key: string) => Promise<Buffer>,
  log: string[] = [],
) {
  const tx = { execute: async () => ({ rows }) } as unknown as Tx;
  const file = await buildXlsx<Row>(
    async (work) => {
      log.push('tx start');
      const result = await work(tx);
      log.push('tx end');
      return result;
    },
    async () => ({
      sheet: 'Surveyed Data',
      header: ['Plot'],
      photoColumns: 2,
      queries: [{} as never],
      cells: (row) => [row.no],
      photoKeys: (row) => row.keys,
      read: (key) => (log.push(`read ${key}`), read(key)),
    }),
  );
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(file as unknown as ExcelJS.Buffer);
  return book.getWorksheet('Surveyed Data')!;
}

describe('buildXlsx', () => {
  it('puts each photo, shrunk, in its row and photo column', async () => {
    const bytes = await photo();
    const sheet = await build(
      [
        { no: '7', keys: ['a', 'b'] },
        { no: '8', keys: [] },
      ],
      async () => bytes,
    );
    expect(sheet.getRow(1).values).toEqual([
      undefined,
      'Plot',
      'Photo 1',
      'Photo 2',
    ]);
    expect(sheet.getCell('A2').value).toBe('7');
    expect(sheet.getCell('A3').value).toBe('8');
    const images = sheet.getImages();
    expect(
      images.map((image) => [
        image.range.tl.nativeRow,
        image.range.tl.nativeCol,
      ]),
    ).toEqual([
      [1, 1],
      [1, 2],
    ]);
    const sizes = images.map(
      (image) =>
        (image.range as unknown as { ext: { width: number; height: number } })
          .ext,
    );
    expect(sizes).toEqual([
      { width: 160, height: 80 },
      { width: 160, height: 80 },
    ]);
  });

  it('writes "Photo not available" when a photo cannot be read', async () => {
    const sheet = await build([{ no: '7', keys: ['gone'] }], async () => {
      throw new Error('missing');
    });
    expect(sheet.getCell('B2').value).toBe('Photo not available');
    expect(sheet.getImages()).toHaveLength(0);
  });

  it('reads the photos only after the database work has ended', async () => {
    const bytes = await photo();
    const log: string[] = [];
    await build([{ no: '7', keys: ['a'] }], async () => bytes, log);
    expect(log).toEqual(['tx start', 'tx end', 'read a']);
  });
});
