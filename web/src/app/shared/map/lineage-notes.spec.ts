import { lineageNotes } from './lineage-notes';

const made = {
  submissionId: 7,
  by: 'Talib',
  at: '2026-11-20T10:00:00Z',
  approvedBy: 'Shani',
  approvedAt: '2026-11-20T10:05:00Z',
};

describe('lineageNotes', () => {
  it('has nothing for a plot never divided or joined', () => {
    expect(lineageNotes(null)).toEqual([]);
    expect(
      lineageNotes({ subPlotOf: null, dividedInto: [], joinedFrom: null, joinedInto: null }),
    ).toEqual([]);
  });

  it('names where a plot came from and each divide, a plot without a number by its id', () => {
    const notes = lineageNotes({
      subPlotOf: { featureId: 5, plotNo: '45', ...made },
      dividedInto: [
        {
          ...made,
          submissionId: 8,
          parts: [
            { featureId: 9, plotNo: '45.1.1' },
            { featureId: 10, plotNo: null },
          ],
        },
      ],
      joinedFrom: {
        ...made,
        submissionId: 9,
        plots: [
          { featureId: 1, plotNo: '46' },
          { featureId: 2, plotNo: '47' },
        ],
      },
      joinedInto: null,
    });
    expect(notes.map((note) => note.title)).toEqual([
      'Sub-plot of plot 45',
      'This plot is split into sub-plots: 45.1.1, 10',
      'Merged from plots 46, 47',
    ]);
    expect(notes[0]!.byLine).toBe('Cut by {0} on {1}');
  });

  it('tells a plot that was joined away where it went', () => {
    const notes = lineageNotes({
      subPlotOf: null,
      dividedInto: [],
      joinedFrom: null,
      joinedInto: { featureId: 3, plotNo: '101 A', ...made },
    });
    expect(notes.map((note) => note.title)).toEqual([
      'Merged into plot 101 A. This plot is no longer on the map.',
    ]);
    expect(notes[0]!.byLine).toBe('Merged by {0} on {1}');
  });
});
