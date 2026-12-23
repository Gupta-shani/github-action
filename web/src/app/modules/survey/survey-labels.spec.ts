import {
  bearingShown,
  dayBound,
  EVENT_LABEL,
  placeLine,
  networkShown,
  shownValue,
  STATUS_LABEL,
  STATUS_PILL,
} from './survey-labels';

describe('survey labels', () => {
  it('has a label for every event the API writes to the survey log', () => {
    // SurveyEvent in api/src/modules/survey/survey-log.ts, plus the sign-in rows.
    const written = [
      'SUBMITTED',
      'RESUBMITTED',
      'AUTO_APPROVED',
      'REVIEW_APPROVED',
      'REVIEW_RETURNED',
      'REVIEW_REJECTED',
      'REVIEW_MODE_ON',
      'REVIEW_MODE_OFF',
      'REVIEWER_ADDED',
      'REVIEWER_REMOVED',
      'REVIEWERS_ASSIGNED',
      'FORM_SAVED',
      'FORM_PUBLISHED',
      'FORM_DISCARDED',
      'PHOTO_UPLOADED',
      'REFUSED',
      'CONFLICT',
      'SIGNED_IN',
      'SIGNED_OUT',
    ];
    expect(written.filter((event) => !EVENT_LABEL[event])).toEqual([]);
  });

  it('shows values as a person reads them', () => {
    expect(shownValue(null)).toBe('–');
    expect(shownValue('')).toBe('–');
    expect(shownValue(['a', 'b'])).toBe('a, b');
    expect(shownValue(true)).toBe('Yes');
    expect(shownValue(false)).toBe('No');
    expect(shownValue(12)).toBe('12');
  });

  it('shows the network in words and leaves out an unknown one', () => {
    expect(networkShown('UNKNOWN')).toBe('');
    expect(networkShown(null)).toBe('');
    expect(networkShown('WIFI')).toBe('Wi-Fi');
    expect(networkShown('OFFLINE')).toBe('offline');
    expect(networkShown('4G')).toBe('4G');
  });

  it('shows a compass bearing with its direction', () => {
    expect(bearingShown(245)).toBe('245° SW');
    expect(bearingShown(359.6)).toBe('0° N');
    expect(bearingShown(90)).toBe('90° E');
  });

  it('has a word and a colour for every status', () => {
    expect(Object.keys(STATUS_LABEL).sort()).toEqual(Object.keys(STATUS_PILL).sort());
  });

  it('turns a picked day into its start, or the next day for an end, and nothing for an empty box', () => {
    expect(dayBound('')).toBeUndefined();
    expect(dayBound('2026-11-20')).toBe(new Date('2026-11-20T00:00:00').toISOString());
    expect(dayBound('2026-11-20', true)).toBe(new Date('2026-11-21T00:00:00').toISOString());
  });

  it('names a scheme survey by its scheme and zone, a village survey by its village first', () => {
    expect(
      placeLine({
        surveyType: 'SCHEME',
        zoneName: 'Zone 1',
        schemeName: 'AMBEDKAR',
        villageName: null,
      }),
    ).toBe('AMBEDKAR (Zone 1)');
    expect(
      placeLine({
        surveyType: 'VILLAGE',
        zoneName: 'Zone 17',
        schemeName: 'Vetican',
        villageName: 'vetican v1',
      }),
    ).toBe('Village vetican v1 · Vetican (Zone 17)');
    expect(
      placeLine({ surveyType: 'VILLAGE', zoneName: null, schemeName: null, villageName: 'NAINI' }),
    ).toBe('Village NAINI');
  });
});
