import { t } from '../../core/i18n';
import type { PlotLineage, PlotRef } from '../../core/services/gis.service';

/** Plot numbers as people read them: "45.1, 45.2" (a plot without a number by its id). */
const numbers = (plots: PlotRef[]): string =>
  plots.map((plot) => plot.plotNo ?? plot.featureId).join(', ');

/** Where a plot came from (cut from, joined from) and each divide of it: a title, and who did it and when. */
export function lineageNotes(lineage: PlotLineage | null | undefined) {
  if (!lineage) return [];
  const { subPlotOf, dividedInto, joinedFrom, joinedInto } = lineage;
  return [
    ...(subPlotOf
      ? [
          {
            title: t('Sub-plot of plot {0}', numbers([subPlotOf])),
            byLine: 'Cut by {0} on {1}' as const,
            made: subPlotOf,
          },
        ]
      : []),
    ...dividedInto.map((divide) => ({
      title: t('This plot is split into sub-plots: {0}', numbers(divide.parts)),
      byLine: 'Split by {0} on {1}' as const,
      made: divide,
    })),
    ...(joinedFrom
      ? [
          {
            title: t('Merged from plots {0}', numbers(joinedFrom.plots)),
            byLine: 'Merged by {0} on {1}' as const,
            made: joinedFrom,
          },
        ]
      : []),
    ...(joinedInto
      ? [
          {
            title: t(
              'Merged into plot {0}. This plot is no longer on the map.',
              numbers([joinedInto]),
            ),
            byLine: 'Merged by {0} on {1}' as const,
            made: joinedInto,
          },
        ]
      : []),
  ];
}
