import { t } from '../../core/i18n';
import type {
  PlotChange,
  SubmissionStatus,
  SurveyPlace,
  Value,
} from '../../core/services/survey.service';

/** Words for what the API sends as codes. Each has its Hindi in hi.ts; screens show them with t.any(). */
export const STATUS_LABEL: Record<SubmissionStatus, string> = {
  SUBMITTED: 'Waiting for review',
  APPROVED: 'Approved',
  RETURNED: 'Returned',
  REJECTED: 'Rejected',
};

/** Pastel status pills keep their colours in both themes (as elsewhere in the portal). */
export const STATUS_PILL: Record<SubmissionStatus, string> = {
  SUBMITTED: 'bg-info-soft text-info',
  APPROVED: 'bg-good-soft text-good',
  RETURNED: 'bg-warn-soft text-warn',
  REJECTED: 'bg-danger-soft text-danger',
};

export const FLAG_LABEL: Record<string, string> = {
  FAR_FROM_FEATURE: 'Far from the plot',
  MOCK_LOCATION: 'Fake GPS',
  POOR_ACCURACY: 'Poor GPS accuracy',
  CLOCK_SKEW: 'Phone clock wrong',
  TOO_FAST: 'Too many too fast',
  PHOTO_LOCATION_MISMATCH: 'Photo taken elsewhere',
  STALE_BASE: 'Plot changed meanwhile',
};

export const EVENT_LABEL: Record<string, string> = {
  SUBMITTED: 'Submitted',
  RESUBMITTED: 'Sent again after return',
  AUTO_APPROVED: 'Approved automatically',
  REVIEW_APPROVED: 'Approved',
  REVIEW_RETURNED: 'Returned',
  REVIEW_REJECTED: 'Rejected',
  REVIEW_MODE_ON: 'Reviewer mode on',
  REVIEW_MODE_OFF: 'Reviewer mode off',
  REVIEWER_ADDED: 'Reviewer added',
  REVIEWER_REMOVED: 'Reviewer removed',
  REVIEWERS_ASSIGNED: 'Reviewer assigned to many schemes',
  FORM_SAVED: 'Form draft saved',
  FORM_PUBLISHED: 'Form published',
  FORM_DISCARDED: 'Form draft discarded',
  PHOTO_UPLOADED: 'Photo uploaded',
  SIGNED_IN: 'Signed in',
  SIGNED_OUT: 'Signed out',
  REFUSED: 'Refused',
  CONFLICT: 'Conflict',
};

/** The kinds of plot change on the Plot changes page. */
export const PLOT_CHANGE_LABEL: Record<PlotChange, string> = {
  NEW_IN_FILE: 'New plot in a file',
  NEW_OUTSIDE: 'New plot outside the files',
  SPLIT: 'Split',
  MERGE: 'Merged',
};

export const CHANNEL_LABEL: Record<string, string> = {
  WEB: 'Web',
  MOBILE: 'Mobile app',
  SYSTEM: 'System',
};

/** The phone's network as a person reads it; "unknown" is left out. */
export function networkShown(code: string | null): string {
  if (!code || code === 'UNKNOWN') return '';
  if (code === 'WIFI') return 'Wi-Fi';
  if (code === 'OFFLINE') return 'offline';
  return code;
}

/** Compass direction: 245 → "245° SW". */
export function bearingShown(degrees: number): string {
  const names = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const d = ((Math.round(degrees) % 360) + 360) % 360;
  return `${d}° ${names[Math.round(d / 45) % 8]}`;
}

/** A value as a person reads it: lists joined, yes/no in words, nothing as a dash. */
export function shownValue(value: Value | undefined): string {
  if (value === null || value === undefined || value === '') return '–';
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

/** A day picked in a date box, as the start (or the end, the next day) of that day in the browser's time. */
export function dayBound(value: string, end = false): string | undefined {
  if (!value) return undefined;
  const date = new Date(`${value}T00:00:00`);
  if (end) date.setDate(date.getDate() + 1);
  return date.toISOString();
}

/**
 * Where a survey (or a plot) is, on one line: a scheme survey "Scheme (Zone)"; a village survey "Village X · Scheme (Zone)",
 * or just the village when its scheme is not known.
 */
export function placeLine(place: SurveyPlace): string {
  const scheme = place.schemeName
    ? place.zoneName
      ? `${place.schemeName} (${place.zoneName})`
      : place.schemeName
    : '';
  if (place.surveyType === 'SCHEME') return scheme;
  const village = t('Village {0}', place.villageName ?? '–');
  return scheme ? `${village} · ${scheme}` : village;
}
