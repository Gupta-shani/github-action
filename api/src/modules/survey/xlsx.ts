import { type SQL } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { Logger } from '@nestjs/common';
import sharp from 'sharp';
import type { Tx } from '../auth/services/auth-audit.service.js';

const logger = new Logger('Xlsx');

/** The longest side of a photo in the sheet, in pixels: big enough to see the plot, small enough to keep the file light. */
const THUMB = 160;
/** Row height that holds a thumbnail (points). */
const PHOTO_ROW_HEIGHT = 125;
/** Photos read and shrunk at the same time. */
const PARALLEL = 16;
/** Column width that holds a thumbnail (characters). */
const PHOTO_COLUMN_WIDTH = 24;

/** What an Excel export holds once its checks passed: the columns, the rows of each query, and the photos of each row. */
export interface XlsxPlan<T> {
  sheet: string;
  header: string[];
  /** How many photo columns follow the header's columns. */
  photoColumns: number;
  queries: SQL[];
  cells: (row: T) => unknown[];
  /** The stored keys of a row's photos, in order. */
  photoKeys: (row: T) => string[];
  /** The bytes of a stored photo. */
  read: (key: string) => Promise<Buffer>;
}

type Thumb = { buffer: Buffer; width: number; height: number } | null;

/** A photo shrunk to a thumbnail, or null when it cannot be read or is not an image. */
async function thumbnail(
  read: (key: string) => Promise<Buffer>,
  key: string,
): Promise<Thumb> {
  try {
    const { data, info } = await sharp(await read(key))
      .rotate()
      .resize(THUMB, THUMB, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 60 })
      .toBuffer({ resolveWithObject: true });
    return { buffer: data, width: info.width, height: info.height };
  } catch {
    return null; // counted and logged once per export by buildXlsx
  }
}

/** Runs work over the items, at most `limit` at a time, keeping their order. */
async function mapLimited<I, O>(
  items: I[],
  limit: number,
  work: (item: I) => Promise<O>,
): Promise<O[]> {
  const out = new Array<O>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const at = next++;
      out[at] = await work(items[at]!);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return out;
}

/**
 * An Excel file with the photos in the cells (shrunk to thumbnails). The checks and rows are read inside `run` (a refused
 * export reads no photos and sends nothing); the photos are fetched after it, so no database connection waits on them.
 * The whole file is built in memory (the streaming writer cannot place images), so callers cap rows and photos first.
 */
export async function buildXlsx<T>(
  run: <R>(work: (tx: Tx) => Promise<R>) => Promise<R>,
  prepare: (tx: Tx) => Promise<XlsxPlan<T>>,
): Promise<Buffer> {
  const { plan, rows } = await run(async (tx) => {
    const plan = await prepare(tx);
    const rows: T[] = [];
    for (const query of plan.queries)
      rows.push(...((await tx.execute(query)).rows as T[]));
    return { plan, rows };
  });

  const keys = rows.map((row) =>
    plan.photoKeys(row).slice(0, plan.photoColumns),
  );
  const thumbs = await mapLimited(keys.flat(), PARALLEL, (key) =>
    thumbnail(plan.read, key),
  );
  const missing = thumbs.filter((thumb) => !thumb).length;
  if (missing > 0)
    logger.warn(
      `${plan.sheet} export: ${missing} of ${thumbs.length} photos could not be read`,
    );

  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(plan.sheet, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  const columns = plan.header.length;
  sheet.columns = [
    ...plan.header.map((header) => ({
      header,
      width: Math.min(40, Math.max(12, header.length + 4)),
    })),
    ...Array.from({ length: plan.photoColumns }, (_, at) => ({
      header: `Photo ${at + 1}`,
      width: PHOTO_COLUMN_WIDTH,
    })),
  ];
  sheet.getRow(1).font = { bold: true };
  let taken = 0;
  rows.forEach((row, index) => {
    const photos = thumbs.slice(taken, (taken += keys[index]!.length));
    // Plain strings are written by ExcelJS as text, never as formulas: keep it so (no formula or rich-text cells for user text).
    const sheetRow = sheet.addRow([
      ...plan.cells(row),
      ...photos.map((photo) => (photo ? '' : 'Photo not available')),
    ]);
    if (photos.length > 0) sheetRow.height = PHOTO_ROW_HEIGHT;
    photos.forEach((photo, slot) => {
      if (!photo) return;
      const id = book.addImage({
        buffer: photo.buffer as unknown as ExcelJS.Buffer,
        extension: 'jpeg',
      });
      sheet.addImage(id, {
        tl: { col: columns + slot + 0.05, row: index + 1 + 0.05 },
        ext: { width: photo.width, height: photo.height },
      });
    });
  });
  return Buffer.from(await book.xlsx.writeBuffer());
}
