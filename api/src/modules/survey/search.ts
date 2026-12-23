import { type SQL, sql } from 'drizzle-orm';
import type { Tx } from '../auth/services/auth-audit.service.js';

/*
 * Searching the large survey tables (surveys, the survey log) a page at a time, in under half a second at 200,000 surveys and
 * 300,000 log rows. Words that few rows hold are found first, each part of the search through its own index, and the page
 * takes those ids; words that many rows hold are checked on the way down the newest-first rows, which meets a page of them
 * at once. foundIds decides which, and finds, in one query.
 */

/** A search of the log that holds fewer rows than this is found first through its indexes; one that holds more is walked. */
export const SPARSE_SEARCH = 2000;
/**
 * The same for surveys. Walking them costs more per row (the labels of each survey's changes are read), so far more are
 * still found first: 40,000 new plots for "shape" took 2.5 s walked and a fraction of that found first.
 */
export const SPARSE_SURVEYS = 50_000;

/** `%words%` for ILIKE, with the wildcards of the words taken literally; null for no words. */
export const likeOf = (q: string | undefined): string | null => {
  const words = q?.trim();
  return words ? `%${words.replace(/[\\%_]/g, '\\$&')}%` : null;
};

/**
 * The ids the parts select, when they select fewer than `most` rows (then all of them were read); null when they select
 * more. One query that both decides and finds, stopping at `most`.
 */
export async function foundIds(
  tx: Tx,
  parts: SQL[],
  most: number,
): Promise<number[] | null> {
  const { rows } = await tx.execute<{ id: number }>(
    sql`SELECT x.id::float8 AS id FROM (${sql.join(parts, sql` UNION ALL `)} LIMIT ${most}) x(id)`,
  );
  return rows.length < most ? [...new Set(rows.map((row) => row.id))] : null;
}

/**
 * The row's id is one of `ids`. Sent as one array the database hashes (a list as a query of its own was read again for
 * every row: 0.7 s at 40,000 ids).
 */
export const idIn = (column: SQL, ids: number[]): SQL =>
  ids.length === 0
    ? sql`FALSE`
    : sql`${column} = ANY(${`{${ids.join(',')}}`}::bigint[])`;

/**
 * Words this short are matched exactly (a survey or plot number) or in names: a trigram index cannot narrow one or two
 * letters, so a search of the values for "27" read every survey (1.7 s). The same rule as the plot search of the surveyed
 * plots page.
 */
export const SHORT_SEARCH = 2;

/** The plot number is the words (any case) when they are short, else holds them. */
export const plotNoMatch = (no: SQL, words: string, like: string): SQL =>
  words.length <= SHORT_SEARCH
    ? sql`lower(${no}) = lower(${words})`
    : sql`${no} ILIKE ${like}`;
