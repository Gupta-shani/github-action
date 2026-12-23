import type * as GeoJSON from 'geojson';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { PlotLineage } from './gis.service';

const API = '/api/v1/survey';

export type SubmissionStatus = 'SUBMITTED' | 'APPROVED' | 'RETURNED' | 'REJECTED';
/** What a survey did: edit a plot, add a new plot, divide a plot (SPLIT) or join plots (MERGE). */
export type SurveyKind = 'EDIT' | 'NEW_PLOT' | 'SPLIT' | 'MERGE';
/** A plot change as the Plot changes page groups them: a new plot in a file or outside every file, a divide, a join. */
export type PlotChange = 'NEW_IN_FILE' | 'NEW_OUTSIDE' | 'SPLIT' | 'MERGE';
export type FieldType =
  | 'TEXT'
  | 'LONG_TEXT'
  | 'INTEGER'
  | 'DECIMAL'
  | 'DATE'
  | 'SELECT'
  | 'MULTI_SELECT'
  | 'YES_NO'
  | 'MOBILE'
  | 'PHOTO'
  | 'NOTE';
export type FieldAccess = 'EDITABLE' | 'READ_ONLY' | 'HIDDEN';
export type Value = string | number | boolean | string[] | null;

/** Where the person may change plots on the web map: the layers, and the places that take a plot outside every file. */
export interface MapRights {
  layers: number[];
  /** Layers of `layers` whose plot number is hidden from the person: a number cannot be typed there (boundary only). */
  numbersHidden: number[];
  outside: { nodeCd: number; schemeCd: number }[];
}

/** A plot as a change on the map starts from it. */
export interface MapPlot {
  geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon;
  version: number;
  plotNo: string | null;
  areaSqM: number | null;
  /** The questions each part of a divide answers (no photos, no plot number), and the plot's answers to start from. */
  fields: FormField[];
  values: Record<string, Value>;
}

/** One part of a divide: its shape, typed plot number and form answers. */
export interface MapPart {
  geometry: GeoJSON.Geometry;
  plotNo: string;
  values: Record<string, Value>;
}

/** A change of plots made on the web map: saved and approved at once. */
export interface MapChange {
  clientUuid: string;
  kind: SurveyKind;
  layerId?: number;
  schemeCd?: number;
  featureId?: number;
  plotNo?: string;
  geometry?: GeoJSON.Geometry;
  parts?: MapPart[];
  keepPart?: number;
  joinWith?: number[];
  /** The version of each plot of joinWith as shown: a join of a plot changed since is refused (409). */
  joinVersions?: number[];
  baseVersion: number;
  remarks?: string;
  /** A new plot's form answers. */
  values?: Record<string, Value>;
}

/** Where a new plot goes: a file, or outside every file its scheme. */
export interface NewPlotPlace {
  layerId?: number;
  schemeCd?: number;
}

/** A drawn new plot measured against the rules (the API refuses a save that breaks one: `problem`). */
export interface NewPlotCheck {
  areaSqM: number;
  perimeterM: number;
  valid: boolean;
  tooSmall: boolean;
  thin: boolean;
  overlaps: {
    layerId: number;
    featureId: number;
    plotNo: string | null;
    areaSqM: number;
    geometry: GeoJSON.Geometry;
  }[];
  outside: { areaSqM: number; geometry: GeoJSON.Geometry } | null;
  away: boolean;
  plotNoUsed: boolean;
  problem: string | null;
}

/** A plot to snap corners to. */
export interface SnapPlot {
  layerId: number;
  featureId: number;
  geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon;
}

export interface CutPart {
  geometry: GeoJSON.Polygon;
  areaSqM: number;
}

export interface Condition {
  field: string;
  op: 'eq' | 'ne' | 'empty' | 'not_empty';
  value?: string | number | boolean;
}

export interface FormField {
  key: string;
  label: string;
  labelHi?: string;
  help?: string;
  helpHi?: string;
  source: 'FILE' | 'NEW';
  attribute?: string;
  type: FieldType;
  access: FieldAccess;
  required: boolean;
  section?: string;
  options?: { value: string; label: string; labelHi?: string }[];
  min?: number;
  max?: number;
  maxLength?: number;
  pattern?: string;
  minPhotos?: number;
  maxPhotos?: number;
  showWhen?: Condition;
  requiredWhen?: Condition;
}

/** The two survey forms: SCHEME for surveys of a scheme's files, VILLAGE for a village's own file. */
export type FormType = 'SCHEME' | 'VILLAGE';

export interface SurveyForm {
  id: number;
  type: FormType;
  version: number;
  status: 'DRAFT' | 'PUBLISHED' | 'RETIRED';
  name: string;
  nameHi: string | null;
  fields: FormField[];
  maxDistanceM: number;
  maxAccuracyM: number;
  updatedAt: string;
  updatedBy: string | null;
  publishedAt: string | null;
  publishedBy: string | null;
}

export interface FormOverview {
  published: SurveyForm | null;
  draft: SurveyForm | null;
  canEdit: boolean;
}

export interface FormDraft {
  name: string;
  nameHi?: string;
  fields: FormField[];
  maxDistanceM: number;
  maxAccuracyM: number;
}

export interface FileAttribute {
  name: string;
  type: string;
  layers: number;
}

export interface SubmissionRow extends SurveyPlace {
  id: number;
  kind: SurveyKind;
  layerId: number;
  featureId: number | null;
  /** The file's Plot_No, as people know the plot (null: the form has no Plot_No field). */
  plotNo: string | null;
  layerName: string;
  fileName: string;
  status: SubmissionStatus;
  flags: string[];
  channel: 'WEB' | 'MOBILE';
  receivedAt: string;
  userId: number;
  surveyor: string;
  /** The file's scheme, or for a village's own file the village (a negative code). */
  schemeCd: number;
  reviewedAt: string | null;
  reviewer: string | null;
  reviewNote: string | null;
  reviewChannel: 'WEB' | 'MOBILE' | 'SYSTEM' | null;
  distanceM: number | null;
  changed: number;
  photos: number;
  resubmitsId: number | null;
  canReview: boolean;
  canResubmit: boolean;
}

export interface Page<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface SubmissionFilters {
  status?: SubmissionStatus | '';
  toReview?: boolean;
  mine?: boolean;
  flag?: string;
  q?: string;
  from?: string;
  to?: string;
  schemeCd?: number;
  /** Only surveys on schemes' files, or only on villages' own files. */
  kind?: PlaceKind;
  page: number;
  pageSize: number;
}

export interface Change {
  label: string;
  property: string;
  source: 'FILE' | 'NEW';
  old: Value;
  new: Value;
  changed: boolean;
}

export interface Point {
  lat: number;
  lon: number;
}

export interface Geometry {
  type: string;
  coordinates: unknown;
}

export interface HistoryEntry {
  id?: number;
  at: string;
  event: string;
  submissionId: number | null;
  who: string | null;
  channel: 'WEB' | 'MOBILE' | 'SYSTEM' | null;
  reason: string | null;
  detail: Record<string, unknown>;
}

/** A plot named by its id and number. */
export interface PlotRef {
  featureId: number;
  plotNo: string | null;
}

/** A part of a divided plot (the part keeping the plot's number is the survey's new shape). */
export interface PlotPart {
  no: string;
  geometry: Geometry;
  areaSqM: number;
  /** The part's own answers, when they were given (old = the divided plot's). */
  changes?: Record<string, Change>;
}

export interface SubmissionDetail extends SurveyPlace {
  id: number;
  kind: SurveyKind;
  layerId: number;
  featureId: number | null;
  /** The plot's number: typed for a new or joined plot, else the plot's own (null: its file has none). */
  plotNo: string | null;
  layerName: string;
  fileName: string;
  formVersion: number;
  formFields: FormField[];
  baseVersion: number;
  resubmitsId: number | null;
  resubmittedAs: number | null;
  schemeCd: number;
  /** A village survey: the scheme the surveyor had open (null for a scheme survey, or when not known). */
  parentSchemeCd: number | null;
  visitNo: number;
  remarks: string | null;
  changes: Record<string, Change>;
  /** A divide: the parts other than the one keeping the plot's number. */
  parts: PlotPart[] | null;
  /** A join: every plot joined, the first one first. */
  joined: PlotRef[] | null;
  oldGeometry: Geometry | null;
  newGeometry: Geometry | null;
  oldAreaSqM: number | null;
  newAreaSqM: number | null;
  userId: number;
  surveyor: string;
  roleName: string | null;
  channel: 'WEB' | 'MOBILE';
  deviceTime: string;
  receivedAt: string;
  clockSkewS: number;
  mapLocation: Point;
  /** The phone's position; none for a change made on the web map. */
  location: Point | null;
  accuracyM: number | null;
  mock: boolean;
  distanceM: number | null;
  inside: boolean | null;
  appVersion: string | null;
  networkType: string | null;
  sentOffline: boolean;
  flags: string[];
  status: SubmissionStatus;
  reviewedAt: string | null;
  reviewer: string | null;
  reviewNote: string | null;
  reviewChannel: 'WEB' | 'MOBILE' | 'SYSTEM' | null;
  maxDistanceM: number;
  device: string | null;
  ip: string | null;
  signedInAt: string | null;
  canReview: boolean;
  /** The people listed to review this survey's scheme: only they can decide it. */
  reviewers: string[];
  photos: {
    id: number;
    fieldKey: string;
    takenAt: string | null;
    size: number;
    sha256: string;
    bearing: number | null;
    location: Point | null;
  }[];
  plotGeometry: Geometry | null;
  history: HistoryEntry[];
}

/** The map colours of surveyed plots, set on Configuration. */
export interface MapColours {
  approvedColour: string;
  waitingColour: string;
  updatedAt: string;
  updatedBy: string | null;
}

/**
 * One scheme or village in the Reviewers table: its mode, the surveys waiting and who is listed (the first two names). A
 * village has no zone; its code is minus its village id.
 */
export interface ReviewerScheme {
  zoneCd: number | null;
  zoneName: string | null;
  schemeCd: number;
  schemeName: string;
  village: boolean;
  on: boolean;
  waiting: number;
  reviewers: number;
  names: string[];
  changedAt: string | null;
  changedReason: string | null;
  changedBy: string | null;
  canChange: boolean;
}

export interface ReviewerFilters {
  q?: string | undefined;
  zoneCd?: number | undefined;
  /** Only schemes, or only villages. */
  kind?: 'scheme' | 'village' | undefined;
  mode?: 'on' | 'off' | undefined;
  reviewers?: 'none' | 'some' | undefined;
  attention?: 'modeOnNoReviewer' | 'waitingNoReviewer' | undefined;
  /** The page, from 1, and its size: the server's defaults when left out. */
  page?: number;
  pageSize?: number;
}

export interface ReviewerPage {
  rows: ReviewerScheme[];
  total: number;
  page: number;
  pageSize: number;
  counts: { modeOnNoReviewer: number; waitingNoReviewer: number; all: number };
}

export interface SchemeReviewers {
  schemeCd: number;
  schemeName: string;
  zoneCd: number | null;
  zoneName: string | null;
  village: boolean;
  on: boolean;
  waiting: number;
  canChange: boolean;
  reviewers: {
    userId: number;
    fullName: string;
    designation: string | null;
    addedBy: string | null;
    addedAt: string;
    /** False when the person no longer holds the review permission at the scheme's place. */
    canReview: boolean;
  }[];
}

export interface ReviewerPerson {
  userId: number;
  fullName: string;
  designation: string | null;
}

/** What a change to many schemes would do: schemes that get the person, already have them, or cannot (no review access). */
export interface BulkCounts {
  total: number;
  already: number;
  noAccess: number;
  add: number;
}

/** The schemes of a bulk change: the ones ticked, or every one the filters match. */
export type BulkScope = { schemeCds: number[] } | { filter: ReviewerFilters };

export interface ChangeRow extends SurveyPlace {
  submissionId: number;
  layerId: number;
  featureId: number | null;
  /** The file's Plot_No, as people know the plot (null: the form has no Plot_No field). */
  plotNo: string | null;
  fileName: string;
  field: string;
  label: string;
  old: Value;
  new: Value;
  surveyor: string;
  receivedAt: string;
  lat: number | null;
  lon: number | null;
  mapLat: number | null;
  mapLon: number | null;
  distanceM: number | null;
  channel: 'WEB' | 'MOBILE';
  photos: number;
  flags: string[];
  status: SubmissionStatus;
  reviewer: string | null;
}

/** One plot a surveyor added, divided or joined (the Plot changes page). */
export interface PlotChangeRow extends SurveyPlace {
  submissionId: number;
  change: PlotChange;
  layerId: number;
  featureId: number | null;
  fileName: string;
  /** Plot numbers before (a divide: the plot; a join: the plots joined) and after. */
  before: string[];
  after: (string | null)[];
  areaBefore: number | null;
  areasAfter: (number | null)[];
  surveyor: string;
  receivedAt: string;
  status: SubmissionStatus;
  reviewer: string | null;
  reviewedAt: string | null;
}

export interface PlotChangeFilters {
  change?: PlotChange | '';
  q?: string;
  status?: SubmissionStatus | '';
  from?: string;
  to?: string;
  page: number;
  pageSize: number;
}

export interface ActivityRow {
  userId: number;
  surveyor: string;
  day: string;
  firstSignIn: string | null;
  signIns: number;
  lastSeen: string | null;
  sent: number;
  flagged: number;
  approved: number;
  refused: number;
}

export interface LogRow {
  id: number;
  at: string;
  event: string;
  schemeCd: number | null;
  schemeName: string | null;
  layerId: number | null;
  featureId: number | null;
  submissionId: number | null;
  formId: number | null;
  who: string | null;
  role: string | null;
  channel: 'WEB' | 'MOBILE' | 'SYSTEM' | null;
  ip: string | null;
  reason: string | null;
  detail: Record<string, unknown>;
}

/** The surveyed plots page: approved plots, or plots not surveyed yet. */
export type PlotTab = 'surveyed' | 'pending' | 'changed';

/** Schemes' layout files, or villages' own files: listed apart, as they cover the same ground. */
export type PlaceKind = 'scheme' | 'village';

/** A plot with an approved survey: its latest approved survey. */
export interface SurveyedPlotRow {
  layerId: number;
  featureId: number;
  plotNo: string | null;
  fileName: string;
  zoneName: string | null;
  schemeName: string | null;
  /** A village's own file: its village (null for a scheme's file). */
  villageName: string | null;
  submissionId: number;
  visitNo: number;
  /** Server time in India, "20/11/2026 15:40". */
  surveyedAt: string;
  surveyor: string;
  approvedBy: string | null;
  approvedAt: string | null;
  /** The status of a later survey of the plot, when there is one (waiting, returned, rejected). */
  newerSurvey: SubmissionStatus | null;
  /** How the plot was made by a survey: a new plot, a join, or a sub-plot (SPLIT); null for a plot from the file. */
  madeBy: SurveyKind | null;
  parentNo: string | null;
  photos: number;
}

/** One survey that cut a plot, joined plots or added a new one. */
export interface ChangedPlotRow {
  layerId: number;
  /** The plot it made; null while a new plot is not on the map yet. */
  featureId: number | null;
  submissionId: number;
  kind: 'NEW_PLOT' | 'SPLIT' | 'MERGE';
  status: SubmissionStatus;
  plotNo: string | null;
  fileName: string;
  zoneName: string | null;
  schemeName: string | null;
  /** A village's own file: its village (null for a scheme's file). */
  villageName: string | null;
  /** Join: the plots that were joined. */
  joined: { plotNo: string | null; featureId: number }[] | null;
  /** Cut: the numbers of the new parts. */
  parts: string[] | null;
  changedAt: string;
  changedBy: string;
  approvedBy: string | null;
}

/** A plot not surveyed yet, and why: never surveyed, a survey waiting or sent back, or a sub-plot not surveyed on its own. */
export interface PendingPlotRow {
  layerId: number;
  featureId: number;
  plotNo: string | null;
  fileName: string;
  zoneName: string | null;
  schemeName: string | null;
  /** A village's own file: its village (null for a scheme's file). */
  villageName: string | null;
  plotStatus: SubmissionStatus | null;
  subPlot: boolean;
  parentNo: string | null;
}

export interface PlotListPage<T> extends Page<T> {
  /** Both tabs for the chosen place; pending is null when too many files are in view to count. */
  counts: { surveyed: number; pending: number | null; changed: number };
  /** Every surveyed plot of the chosen files (whoever surveyed it) out of all their plots. */
  progress: { surveyed: number; total: number };
  /** Surveyed plots of each kind, for the Schemes / Villages switch; null when the person sees no file of that kind. */
  kinds: Record<PlaceKind, number | null>;
  /** Zones; on the villages side the zones the villages lie in. */
  zones: { zoneCd: number; name: string | null }[];
  /** Schemes; on the villages side the schemes the villages lie in. */
  schemes: { schemeCd: number; zoneCd: number | null; name: string | null }[];
  /** The villages side only: each village (its place code, negative) and the schemes it lies in. */
  villages: { villageCd: number; name: string | null; schemeCds: number[] }[];
  /** Files; schemeCd is the file's place: its scheme, or its village (negative). */
  files: { layerId: number; schemeCd: number; name: string }[];
}

export interface PlotListFilters {
  tab: PlotTab;
  kind: PlaceKind;
  zoneCd?: number;
  schemeCd?: number;
  /** The villages side only: one village (its place code, negative). */
  villageCd?: number;
  layerId?: number;
  from?: string;
  to?: string;
  q?: string;
  page: number;
  pageSize: number;
}

/** A plot's page: its values (approved over imported), photos, history and where it came from. */
/**
 * Where a survey was made. A scheme survey: its zone and scheme, no village. A village survey: its village, and the scheme
 * (with its zone) the surveyor had open, or for a plot page the schemes the village lies in ("A, B"; null when not known).
 */
export interface SurveyPlace {
  surveyType: SurveyType;
  zoneName: string | null;
  schemeName: string | null;
  villageName: string | null;
}

export type SurveyType = 'SCHEME' | 'VILLAGE';

export interface PlotView extends SurveyPlace {
  layerId: number;
  featureId: number;
  plotNo: string | null;
  fileName: string;
  /** The file's scheme, or for a village's own file the village (a negative code). */
  schemeCd: number;
  values: Record<string, Value>;
  version: number;
  status: SubmissionStatus | 'PENDING';
  areaSqM: number | null;
  center: Point | null;
  lineage: PlotLineage | null;
  photos: {
    id: number;
    fieldKey: string;
    takenAt: string | null;
    submissionId: number;
    status: SubmissionStatus;
  }[];
  history: HistoryEntry[];
  /** The published form's questions, by the value each one holds, to name values and show choices by label. */
  fields: {
    property: string;
    label: string;
    labelHi: string | null;
    options: FormField['options'] | null;
  }[];
}

/** Filters sent as query parameters; empty ones are left out. */
function params(values: object): HttpParams {
  let p = new HttpParams();
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null || value === '' || value === false) continue;
    p = p.set(key, String(value));
  }
  return p;
}

/** The survey API: the form, submissions and review, reviewer mode, photos and reports. */
@Injectable({ providedIn: 'root' })
export class SurveyService {
  private readonly http = inject(HttpClient);

  formOverview(type: FormType): Promise<FormOverview> {
    return firstValueFrom(this.http.get<FormOverview>(`${API}/form`, { params: { type } }));
  }

  formAttributes(): Promise<FileAttribute[]> {
    return firstValueFrom(this.http.get<FileAttribute[]>(`${API}/form/attributes`));
  }

  saveDraft(type: FormType, draft: FormDraft): Promise<SurveyForm> {
    return firstValueFrom(
      this.http.put<SurveyForm>(`${API}/form/draft`, draft, { params: { type } }),
    );
  }

  publishDraft(type: FormType): Promise<SurveyForm> {
    return firstValueFrom(
      this.http.post<SurveyForm>(`${API}/form/draft/publish`, null, { params: { type } }),
    );
  }

  discardDraft(type: FormType): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`${API}/form/draft`, { params: { type } }));
  }

  submissions(filters: SubmissionFilters): Promise<Page<SubmissionRow>> {
    return firstValueFrom(
      this.http.get<Page<SubmissionRow>>(`${API}/submissions`, { params: params(filters) }),
    );
  }

  submission(id: number): Promise<SubmissionDetail> {
    return firstValueFrom(this.http.get<SubmissionDetail>(`${API}/submissions/${id}`));
  }

  review(
    id: number,
    decision: 'APPROVE' | 'RETURN' | 'REJECT',
    note: string,
  ): Promise<{ id: number; status: SubmissionStatus }> {
    return firstValueFrom(
      this.http.post<{ id: number; status: SubmissionStatus }>(`${API}/submissions/${id}/review`, {
        decision,
        note: note || undefined,
      }),
    );
  }

  /** A photo as a file: images cannot carry this tab's session header, so the page shows it from memory. */
  photo(id: number): Promise<Blob> {
    return firstValueFrom(this.http.get(`${API}/photos/${id}`, { responseType: 'blob' }));
  }

  mapColours(): Promise<MapColours> {
    return firstValueFrom(this.http.get<MapColours>(`${API}/form/colours`));
  }

  saveMapColours(
    colours: Pick<MapColours, 'approvedColour' | 'waitingColour'>,
  ): Promise<MapColours> {
    return firstValueFrom(this.http.put<MapColours>(`${API}/form/colours`, colours));
  }

  reviewerSchemes(filters: ReviewerFilters): Promise<ReviewerPage> {
    return firstValueFrom(
      this.http.get<ReviewerPage>(`${API}/reviewers/schemes`, { params: params(filters) }),
    );
  }

  reviewerZones(): Promise<{ zoneCd: number; name: string }[]> {
    return firstValueFrom(
      this.http.get<{ zoneCd: number; name: string }[]>(`${API}/reviewers/zones`),
    );
  }

  reviewerScheme(schemeCd: number): Promise<SchemeReviewers> {
    return firstValueFrom(this.http.get<SchemeReviewers>(`${API}/reviewers/schemes/${schemeCd}`));
  }

  /** People who can be listed for the scheme, found by name. */
  reviewerCandidates(schemeCd: number, q: string): Promise<ReviewerPerson[]> {
    return firstValueFrom(
      this.http.get<ReviewerPerson[]>(`${API}/reviewers/schemes/${schemeCd}/candidates`, {
        params: params({ q }),
      }),
    );
  }

  /** People who hold the review permission somewhere, found by name (for a change to many schemes). */
  reviewerPeople(q: string): Promise<ReviewerPerson[]> {
    return firstValueFrom(
      this.http.get<ReviewerPerson[]>(`${API}/reviewers/people`, { params: params({ q }) }),
    );
  }

  addReviewer(schemeCd: number, userId: number, reason: string): Promise<unknown> {
    return firstValueFrom(
      this.http.post(`${API}/reviewers/schemes/${schemeCd}`, { userId, reason }),
    );
  }

  removeReviewer(schemeCd: number, userId: number, reason: string): Promise<unknown> {
    return firstValueFrom(
      this.http.delete(`${API}/reviewers/schemes/${schemeCd}/${userId}`, {
        params: params({ reason }),
      }),
    );
  }

  previewReviewers(userId: number, reason: string, scope: BulkScope): Promise<BulkCounts> {
    return firstValueFrom(
      this.http.post<BulkCounts>(`${API}/reviewers/bulk/preview`, { userId, reason, ...scope }),
    );
  }

  assignReviewers(userId: number, reason: string, scope: BulkScope): Promise<BulkCounts> {
    return firstValueFrom(
      this.http.post<BulkCounts>(`${API}/reviewers/bulk`, { userId, reason, ...scope }),
    );
  }

  setReviewMode(
    schemeCd: number,
    on: boolean,
    reason: string,
  ): Promise<{ schemeCd: number; on: boolean }> {
    return firstValueFrom(
      this.http.put<{ schemeCd: number; on: boolean }>(`${API}/review-modes/${schemeCd}`, {
        on,
        reason,
      }),
    );
  }

  changes(filters: SubmissionFilters): Promise<Page<ChangeRow>> {
    return firstValueFrom(
      this.http.get<Page<ChangeRow>>(`${API}/reports/changes`, { params: params(filters) }),
    );
  }

  changesCsv(filters: Omit<SubmissionFilters, 'page' | 'pageSize'>): Promise<Blob> {
    return firstValueFrom(
      this.http.get(`${API}/reports/changes.csv`, {
        params: params(filters),
        responseType: 'blob',
      }),
    );
  }

  plotChanges(filters: PlotChangeFilters): Promise<Page<PlotChangeRow>> {
    return firstValueFrom(
      this.http.get<Page<PlotChangeRow>>(`${API}/reports/plot-changes`, {
        params: params(filters),
      }),
    );
  }

  plotChangesCsv(filters: Omit<PlotChangeFilters, 'page' | 'pageSize'>): Promise<Blob> {
    return firstValueFrom(
      this.http.get(`${API}/reports/plot-changes.csv`, {
        params: params(filters),
        responseType: 'blob',
      }),
    );
  }

  plotList<T extends SurveyedPlotRow | PendingPlotRow | ChangedPlotRow>(
    filters: PlotListFilters,
  ): Promise<PlotListPage<T>> {
    return firstValueFrom(
      this.http.get<PlotListPage<T>>(`${API}/reports/plots`, { params: params(filters) }),
    );
  }

  /** The surveyed plots as Excel with their photos, the plots not surveyed as CSV. */
  plotListFile(filters: Omit<PlotListFilters, 'page' | 'pageSize'>): Promise<Blob> {
    const file = filters.tab === 'surveyed' ? 'plots.xlsx' : 'plots.csv';
    return firstValueFrom(
      this.http.get(`${API}/reports/${file}`, { params: params(filters), responseType: 'blob' }),
    );
  }

  plotView(layerId: number, featureId: number): Promise<PlotView> {
    return firstValueFrom(this.http.get<PlotView>(`${API}/reports/plots/${layerId}/${featureId}`));
  }

  /** One page of surveyor-days between from and to, newest day first; `q` keeps the surveyors whose name holds it. */
  activity(
    from: string,
    to: string,
    page: { q?: string; page: number; pageSize: number },
  ): Promise<Page<ActivityRow>> {
    return firstValueFrom(
      this.http.get<Page<ActivityRow>>(`${API}/reports/activity`, {
        params: params({ from, to, ...page }),
      }),
    );
  }

  log(filters: {
    event?: string;
    q?: string;
    page: number;
    pageSize: number;
  }): Promise<Page<LogRow>> {
    return firstValueFrom(
      this.http.get<Page<LogRow>>(`${API}/reports/log`, { params: params(filters) }),
    );
  }

  mapRights(): Promise<MapRights> {
    return firstValueFrom(this.http.get<MapRights>(`${API}/map-changes/rights`));
  }

  mapPlot(layerId: number, featureId: number): Promise<MapPlot> {
    return firstValueFrom(
      this.http.get<MapPlot>(`${API}/map-changes/plots/${layerId}/${featureId}`),
    );
  }

  /** The parts the lines would cut the plot into; nothing is saved. */
  cutPlot(
    layerId: number,
    featureId: number,
    lines: GeoJSON.LineString[],
  ): Promise<{ parts: CutPart[] }> {
    return firstValueFrom(
      this.http.post<{ parts: CutPart[] }>(`${API}/map-changes/cut`, {
        layerId,
        featureId,
        lines: lines.map((geometry) => ({ geometry })),
      }),
    );
  }

  /** The questions a new plot in this file (or outside every file) answers. */
  newPlotFields(place: NewPlotPlace): Promise<{ fields: FormField[] }> {
    return firstValueFrom(
      this.http.get<{ fields: FormField[] }>(`${API}/map-changes/new-plot/fields`, {
        params: params({ ...place }),
      }),
    );
  }

  /** Measures a drawn new plot against the rules; nothing is saved. */
  checkNewPlot(
    place: NewPlotPlace,
    geometry: GeoJSON.Geometry,
    plotNo: string,
  ): Promise<NewPlotCheck> {
    return firstValueFrom(
      this.http.post<NewPlotCheck>(`${API}/map-changes/new-plot/check`, {
        ...place,
        geometry,
        ...(plotNo ? { plotNo } : {}),
      }),
    );
  }

  /** The plots of these layers in the view, to snap corners to. */
  snapPlots(
    layers: number[],
    bbox: [number, number, number, number],
  ): Promise<{ plots: SnapPlot[]; more: boolean }> {
    return firstValueFrom(
      this.http.get<{ plots: SnapPlot[]; more: boolean }>(`${API}/map-changes/snap`, {
        params: { layers: layers.join(','), bbox: bbox.map((n) => n.toFixed(7)).join(',') },
      }),
    );
  }

  changeOnMap(change: MapChange): Promise<{ id: number; status: SubmissionStatus }> {
    return firstValueFrom(
      this.http.post<{ id: number; status: SubmissionStatus }>(`${API}/map-changes`, change),
    );
  }
}
