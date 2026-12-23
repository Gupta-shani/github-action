import { once } from 'node:events';
import { PassThrough, type Readable } from 'node:stream';
import { BadRequestException } from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import type { Tx } from '../auth/services/auth-audit.service.js';

/** A text a spreadsheet would run as a formula: = + - @ first (after any spaces), or a tab, return or | first. */
const FORMULA = /^(\s*[=+\-@]|[\t\r|])/;
/** A plain number such as -12.5: a spreadsheet reads it as the number, not a formula. */
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

/**
 * One CSV cell. A formula-like text (FORMULA) is prefixed with ' so it stays text; a number stays a number, -12.5 too,
 * as a number or as text. Quotes, commas and line breaks are quoted (RFC 4180).
 */
export const csvCell = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  let text =
    typeof value === 'object'
      ? JSON.stringify(value)
      : String(value as string | number | boolean | bigint);
  if (
    typeof value === 'string' &&
    FORMULA.test(text) &&
    !PLAIN_NUMBER.test(text)
  )
    text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** One CSV line. */
const csvLine = (cells: unknown[]): string => cells.map(csvCell).join(',');

/** The most rows one CSV export holds. */
export const CSV_MAX_ROWS = 200_000;

/**
 * An export with more than CSV_MAX_ROWS rows would be cut short: it is refused, so nobody gets part of the data without
 * knowing it, and is asked to narrow the filters instead. Counted before the rows are read, so a refused export reads nothing.
 */
export function exportSize(count: number, max = CSV_MAX_ROWS): void {
  if (count > max) {
    throw new BadRequestException(
      `More than ${max.toLocaleString('en-IN')} rows: narrow the filters (zone, scheme, file or dates) and download again`,
    );
  }
}

/** Rows read from the database per round trip while an export streams. */
const BATCH = 2000;

/** The rows of each query in turn, read through a cursor in batches of BATCH rows, so memory stays flat whatever the size. */
export async function* cursorRows(
  tx: Tx,
  queries: SQL[],
): AsyncGenerator<Record<string, unknown>[]> {
  for (const query of queries) {
    await tx.execute(sql`DECLARE csv_rows NO SCROLL CURSOR FOR ${query}`);
    for (;;) {
      const { rows } = await tx.execute<Record<string, unknown>>(
        sql.raw(`FETCH ${BATCH} FROM csv_rows`),
      );
      if (rows.length === 0) break;
      yield rows;
    }
    await tx.execute(sql`CLOSE csv_rows`);
  }
}

/** What an export sends once its checks passed: the header, then the rows of each query in turn, each made into cells. */
export interface CsvPlan<T> {
  header: unknown[];
  queries: SQL[];
  cells: (row: T) => unknown[];
}

/**
 * A CSV export streamed as it is read, so memory stays flat whatever its size and the download starts at once. `prepare`
 * runs first inside the transaction: its checks (permissions, size) refuse with an error answer before anything is sent.
 * Then each query is read through a cursor in batches of BATCH rows. A download the browser gave up stops the reading.
 */
export function streamCsv<T>(
  run: (work: (tx: Tx) => Promise<void>) => Promise<unknown>,
  prepare: (tx: Tx) => Promise<CsvPlan<T>>,
): Promise<Readable> {
  return new Promise((resolve, reject) => {
    const out = new PassThrough();
    let started = false;
    run(async (tx) => {
      const plan = await prepare(tx);
      started = true;
      resolve(out);
      out.write(`\uFEFF${csvLine(plan.header)}`);
      for await (const rows of cursorRows(tx, plan.queries)) {
        if (out.destroyed) return;
        if (
          !out.write(
            rows.map((row) => `\r\n${csvLine(plan.cells(row as T))}`).join(''),
          )
        ) {
          await Promise.race([once(out, 'drain'), once(out, 'close')]);
        }
      }
    }).then(
      () => out.end(),
      (error: unknown) =>
        started ? out.destroy(error as Error) : reject(error),
    );
  });
}
