import { BadRequestException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Tx } from '../auth/services/auth-audit.service.js';
import { plotNoOf } from './survey-place.js';

/** Who made a plot change and when: the surveyor who sent it, and the reviewer who approved it. */
interface Made {
  submissionId: number;
  by: string;
  at: string;
  approvedBy: string | null;
  approvedAt: string | null;
}

export interface PlotRef {
  featureId: number;
  plotNo: string | null;
}

/** Where a plot came from and what became of it: shown with its details on the phone and on the portal. */
export interface PlotLineage {
  /** A sub-plot: the plot it was cut from. */
  subPlotOf: (PlotRef & Made) | null;
  /** Each approved divide of this plot, with the sub-plots it made. */
  dividedInto: (Made & { parts: PlotRef[] })[];
  /** A joined plot: the plots it was made from. */
  joinedFrom: (Made & { plots: PlotRef[] }) | null;
  /** Joined away into another plot (no longer on the map). */
  joinedInto: (PlotRef & Made) | null;
}

/** The lineage without plot numbers (plots then show by their id), for a caller from whom the file's plot number is hidden. */
export function lineageWithoutNumbers(lineage: PlotLineage): PlotLineage {
  const ref = <T extends PlotRef>(plot: T): T => ({ ...plot, plotNo: null });
  return {
    subPlotOf: lineage.subPlotOf && ref(lineage.subPlotOf),
    dividedInto: lineage.dividedInto.map((divide) => ({
      ...divide,
      parts: divide.parts.map(ref),
    })),
    joinedFrom: lineage.joinedFrom && {
      ...lineage.joinedFrom,
      plots: lineage.joinedFrom.plots.map(ref),
    },
    joinedInto: lineage.joinedInto && ref(lineage.joinedInto),
  };
}

/** The imported table of a layer; the id is a number from the database. */
const fileTable = (layerId: number) => {
  if (!Number.isSafeInteger(layerId) || layerId <= 0)
    throw new BadRequestException('No such layer');
  return sql.raw(`gis.f_${layerId}`);
};

const made = (o: string) =>
  sql.raw(`'submissionId', ${o}.submission_id, 'by', (SELECT full_name FROM auth.users WHERE user_id = ${o}.user_id),
           'at', ${o}.received_at, 'approvedBy', (SELECT full_name FROM auth.users WHERE user_id = ${o}.reviewed_by),
           'approvedAt', ${o}.reviewed_at`);

/** The number of a plot as it stands (approved values over imported ones). */
const numberOf = (layerId: number, featureId: string) =>
  sql`(SELECT ${plotNoOf('COALESCE(x.current_values, y.properties)')}
         FROM (SELECT 1) one
         LEFT JOIN survey.feature_state x ON x.layer_id = ${layerId} AND x.feature_id = ${sql.raw(featureId)}
         LEFT JOIN ${fileTable(layerId)} y ON y.feature_id = ${sql.raw(featureId)})`;

/** Where a plot came from (cut from, joined from) and what became of it (divided, joined away). */
export async function plotLineage(
  tx: Pick<Tx, 'execute'>,
  layerId: number,
  featureId: number,
): Promise<PlotLineage> {
  const { rows } = await tx.execute<PlotLineage & Record<string, unknown>>(sql`
    SELECT
      (SELECT json_build_object('featureId', fs.parent_feature_id::float8, 'plotNo', ${numberOf(layerId, 'fs.parent_feature_id')}, ${made('o')})
         FROM survey.submissions o WHERE o.submission_id = fs.origin_submission_id AND fs.parent_feature_id IS NOT NULL) AS "subPlotOf",
      COALESCE((SELECT json_agg(json_build_object(${made('o')},
                  'parts', (SELECT COALESCE(json_agg(json_build_object('featureId', c.feature_id::float8, 'plotNo', ${plotNoOf('c.current_values')})
                                                     ORDER BY c.feature_id), '[]')
                              FROM survey.feature_state c WHERE c.layer_id = ${layerId} AND c.origin_submission_id = o.submission_id))
                  ORDER BY o.submission_id)
                  FROM survey.submissions o
                 WHERE o.layer_id = ${layerId} AND o.feature_id = ${featureId} AND o.kind = 'SPLIT' AND o.status = 'APPROVED'), '[]') AS "dividedInto",
      (SELECT json_build_object('plots', o.joined, ${made('o')})
         FROM survey.submissions o WHERE o.submission_id = fs.origin_submission_id AND o.kind = 'MERGE') AS "joinedFrom",
      (SELECT json_build_object('featureId', n.feature_id::float8, 'plotNo', ${plotNoOf('n.current_values')}, ${made('o')})
         FROM survey.submissions o JOIN survey.feature_state n ON n.layer_id = ${layerId} AND n.origin_submission_id = o.submission_id
        WHERE o.submission_id = fs.gone_submission_id) AS "joinedInto"
      FROM (SELECT 1) one
      LEFT JOIN survey.feature_state fs ON fs.layer_id = ${layerId} AND fs.feature_id = ${featureId}`);
  const row = rows[0]!;
  return {
    subPlotOf: row.subPlotOf,
    dividedInto: row.dividedInto,
    joinedFrom: row.joinedFrom,
    joinedInto: row.joinedInto,
  };
}
