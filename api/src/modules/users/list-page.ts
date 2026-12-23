import { Transform, Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { type SQL, sql } from 'drizzle-orm';
import type { Tx } from '../auth/services/auth-audit.service.js';

/** Counting stops past this many: a longer list reports COUNT_CAP + 1 (shown as "more than 10,000"), and the search narrows it. */
export const COUNT_CAP = 10_000;

/** One page of an administration list: the words looked for, how many rows, and from which row. */
export class ListQuery {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q = '';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 25;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(COUNT_CAP)
  offset = 0;
}

/** The rows of one page, and how many rows the whole list has (COUNT_CAP + 1 when there are more than COUNT_CAP). */
export type Page<T> = { rows: T[]; total: number };

/** True when one of the texts contains the words, in any case; always true for no words. */
export const matches = (q: string, ...texts: SQL[]): SQL =>
  q === ''
    ? sql`TRUE`
    : sql`strpos(lower(concat_ws(' ', ${sql.join(texts, sql`, `)})), lower(${q})) > 0`;

/** One page of `select ... from` in a stable `order`, and the count of the whole list. `from` holds the FROM and the WHERE. */
export async function paged<T extends Record<string, unknown>>(
  tx: Tx,
  select: SQL,
  from: SQL,
  order: SQL,
  { limit, offset }: ListQuery,
): Promise<Page<T>> {
  const { rows } = await tx.execute<T>(
    sql`${select} ${from} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`,
  );
  const { rows: counted } = await tx.execute<{ n: number }>(
    sql`SELECT count(*)::int AS n FROM (SELECT 1 ${from} LIMIT ${COUNT_CAP + 1}) capped`,
  );
  return { rows: rows as T[], total: counted[0]!.n };
}
