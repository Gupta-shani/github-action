import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsISO8601,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  NotEquals,
  ValidateNested,
} from 'class-validator';

export const KINDS = ['EDIT', 'NEW_PLOT', 'SPLIT', 'MERGE'] as const;
/** Most parts one divide may make, and most plots one join may take. */
export const MAX_PARTS = 10;
export const NETWORKS = [
  'WIFI',
  '5G',
  '4G',
  '3G',
  '2G',
  'OFFLINE',
  'UNKNOWN',
] as const;
export const DECISIONS = ['APPROVE', 'RETURN', 'REJECT'] as const;
export const STATUSES = [
  'SUBMITTED',
  'APPROVED',
  'RETURNED',
  'REJECTED',
] as const;

export class PointDto {
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat: number;

  @IsNumber()
  @Min(-180)
  @Max(180)
  lon: number;
}

/** Where the phone was when the surveyor pressed Submit. */
export class LocationDto extends PointDto {
  @IsNumber()
  @Min(0)
  @Max(100000)
  accuracyM: number;

  @IsOptional()
  @IsISO8601()
  fixTime?: string;

  @IsOptional()
  @IsBoolean()
  mock?: boolean;
}

/** One part of a divided plot. */
export class PartDto {
  @IsObject()
  geometry: Record<string, unknown>;

  /** The part's plot number, typed for every part (unique in the file). Without it the parts are numbered 45.1, 45.2… */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  plotNo?: string;

  /** The part's form answers (field key → value), starting from the divided plot's. The app's kept part: `values`. */
  @IsOptional()
  @IsObject()
  values?: Record<string, unknown>;
}

/**
 * What a change of plots carries: which plot, what kind, the shapes. The web map sends just this (saved without review:
 * no form, photos or phone location); the app sends a whole survey (SubmitSurveyDto).
 */
export class PlotShapeDto {
  @IsUUID()
  clientUuid: string;

  @IsIn(KINDS)
  kind: (typeof KINDS)[number];

  /** The plot's file layer. Absent only for a new plot outside every file: then schemeCd names its scheme. */
  @IsOptional()
  @IsInt()
  @Min(1)
  layerId?: number;

  /** A new plot outside every file: the scheme or village (negative code) it is drawn in (it goes into that place's "Surveyor-added plots"). */
  @IsOptional()
  @IsInt()
  @NotEquals(0)
  schemeCd?: number;

  /**
   * A village survey: the scheme the surveyor had open (a village can lie in more than one). It must have a file in that
   * village. Without it the village's only scheme is taken, or none when it lies in several. Not sent for a scheme survey.
   */
  @IsOptional()
  @IsInt()
  @Min(1)
  parentSchemeCd?: number;

  /** The plot (EDIT, SPLIT; MERGE: the first plot joined). A plot made by a survey has an id above 10^12. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  featureId?: number;

  /** The plot number the surveyor typed: required for a new plot and for a joined plot. */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  plotNo?: string;

  /** SPLIT: every part (GeoJSON polygons, WGS 84), 2 to 10, together covering the plot. */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(MAX_PARTS)
  @ValidateNested({ each: true })
  @Type(() => PartDto)
  parts?: PartDto[];

  /** SPLIT: the part that stays this plot; the others become sub-plots. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_PARTS - 1)
  keepPart?: number;

  /** MERGE: the other plots joined to featureId (same file, touching), 1 to 9. */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_PARTS - 1)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(Number.MAX_SAFE_INTEGER, { each: true })
  joinWith?: number[];

  /** MERGE from the web map: the version of each plot of joinWith as it was shown (a plot changed since refuses the join). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_PARTS - 1)
  @IsInt({ each: true })
  @Min(0, { each: true })
  joinVersions?: number[];

  /** The plot version the surveyor saw (0 = never surveyed). */
  @IsInt()
  @Min(0)
  baseVersion: number;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  remarks?: string;

  /** GeoJSON geometry (WGS 84): the new shape of the plot, or the drawn plot. */
  @IsOptional()
  @IsObject()
  geometry?: Record<string, unknown>;
}

/** A change saved from the web map: a new plot also carries its form answers (field key → value). */
export class MapChangeDto extends PlotShapeDto {
  @IsOptional()
  @IsObject()
  values?: Record<string, unknown>;
}

/** Where a new plot drawn on the web map goes: a file (layerId), or outside every file, its scheme (schemeCd). */
export class NewPlotPlaceDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  layerId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @NotEquals(0)
  schemeCd?: number;
}

/** A new plot drawn on the web map, checked against the new-plot rules before it is saved (nothing is saved). */
export class NewPlotCheckDto extends NewPlotPlaceDto {
  @IsObject()
  geometry: Record<string, unknown>;

  /** The typed plot number: said back whether it is already used in the file. */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(40)
  plotNo?: string;
}

/** The plots near the pointer to snap to: these layers, inside this box (west, south, east, north in degrees). */
export class SnapQueryDto {
  @Transform(({ value }) =>
    typeof value === 'string' ? value.split(',').map(Number) : value,
  )
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsInt({ each: true })
  @Min(1, { each: true })
  layers: number[];

  @Transform(({ value }) =>
    typeof value === 'string' ? value.split(',').map(Number) : value,
  )
  @IsArray()
  @ArrayMinSize(4)
  @ArrayMaxSize(4)
  @IsNumber({}, { each: true })
  @Min(-180, { each: true })
  @Max(180, { each: true })
  bbox: number[];
}

/** A cut line of a divide on the web map (GeoJSON LineString, WGS 84). */
export class CutLineDto {
  @IsObject()
  geometry: Record<string, unknown>;
}

/** The plot cut by lines drawn across it: the parts it would make, before anything is saved. */
export class CutDto {
  @IsInt()
  @Min(1)
  layerId: number;

  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  featureId: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_PARTS - 1)
  @ValidateNested({ each: true })
  @Type(() => CutLineDto)
  lines: CutLineDto[];
}

/** One Submit from the app: the change, the form's answers, photos and where the phone was. */
export class SubmitSurveyDto extends PlotShapeDto {
  @IsInt()
  @Min(1)
  formVersion: number;

  /**
   * The visit result, sent by app builds from before migration 90. Accepted and ignored: refusing it would make the app
   * delete those surveys and their photos.
   */
  @IsOptional()
  @IsIn(['SURVEYED', 'OWNER_ABSENT', 'LOCKED', 'DISPUTED', 'NOT_FOUND'])
  outcome?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  resubmitsId?: number;

  /** Still accepted from older apps, but not used: a village survey's village is its file's village; a scheme survey has none. */
  @IsOptional()
  @IsInt()
  @Min(1)
  villageId?: number;

  /** Field key → value, for the fields of the form. */
  @IsObject()
  values: Record<string, unknown>;

  /** The plot's point on the map: where the surveyor tapped it (a drawn plot: its middle). Required. */
  @IsDefined({ message: 'mapLocation is required' })
  @ValidateNested()
  @Type(() => PointDto)
  mapLocation: PointDto;

  /** The phone's own position at Submit. Required: a survey is never sent without location. */
  @IsDefined({
    message: 'location is required: a survey is never sent without location',
  })
  @ValidateNested()
  @Type(() => LocationDto)
  location: LocationDto;

  @IsISO8601()
  deviceTime: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  appVersion?: string;

  @IsOptional()
  @IsIn(NETWORKS)
  networkType?: (typeof NETWORKS)[number];

  @IsOptional()
  @IsBoolean()
  sentOffline?: boolean;

  @IsArray()
  @ArrayMaxSize(30)
  @IsUUID('all', { each: true })
  photoUuids: string[] = [];
}

export class ReviewDto {
  @IsIn(DECISIONS)
  decision: (typeof DECISIONS)[number];

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

export class ReviewModeDto {
  @IsBoolean()
  on: boolean;

  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  reason: string;
}

/** The schemes table of the Reviewers tab: search, zone, mode and reviewers filters, paged on the server. */
export class ReviewerSchemesQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  zoneCd?: number;

  /** Only schemes, or only villages. */
  @IsOptional()
  @IsIn(['scheme', 'village'])
  kind?: 'scheme' | 'village';

  @IsOptional()
  @IsIn(['on', 'off'])
  mode?: 'on' | 'off';

  @IsOptional()
  @IsIn(['none', 'some'])
  reviewers?: 'none' | 'some';

  /** modeOnNoReviewer: reviewer mode on and nobody listed. waitingNoReviewer: surveys waiting and nobody listed. */
  @IsOptional()
  @IsIn(['modeOnNoReviewer', 'waitingNoReviewer'])
  attention?: 'modeOnNoReviewer' | 'waitingNoReviewer';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 25;
}

export class ReviewerCandidatesQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  q?: string;
}

export class ReviewerAddDto {
  @IsInt()
  @Min(1)
  userId: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  reason: string;
}

export class ReviewerReasonDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  reason: string;
}

/** Most schemes one bulk change may name by hand; "everything matching the filters" is not limited by this. */
export const MAX_BULK_SCHEMES = 20000;

/** A bulk change: the people go to the schemes ticked (schemeCds) or to every scheme the filters match (filter), not both. */
export class ReviewerBulkDto {
  @IsInt()
  @Min(1)
  userId: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  reason: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_BULK_SCHEMES)
  @IsInt({ each: true })
  schemeCds?: number[];

  @IsOptional()
  @ValidateNested()
  @Type(() => ReviewerSchemesQueryDto)
  filter?: ReviewerSchemesQueryDto;
}

const DISTANCE_LIMIT = 'The distance limit is a whole number of 5 m or more';
const ACCURACY_LIMIT =
  'The GPS accuracy limit is a whole number from 1 to 500 m';

/** The map colours of surveyed plots (Configuration → Colour configuration). */
export class MapColoursDto {
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'Choose the approved colour' })
  approvedColour: string;

  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'Choose the waiting colour' })
  waitingColour: string;
}

/** Which of the two forms: the scheme form or the village form. */
export const FORM_TYPES = ['SCHEME', 'VILLAGE'] as const;
export type FormType = (typeof FORM_TYPES)[number];

/** ?type= of the form routes. Left out: the scheme form (what apps sent before there were two forms). */
export class FormTypeQueryDto {
  @IsOptional()
  @IsIn(FORM_TYPES, { message: 'type is SCHEME or VILLAGE' })
  type: FormType = 'SCHEME';
}

export class FormDraftDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  nameHi?: string;

  @IsArray()
  fields: unknown[];

  @IsOptional()
  @IsInt({ message: DISTANCE_LIMIT })
  @Min(5, { message: DISTANCE_LIMIT })
  maxDistanceM?: number;

  @IsOptional()
  @IsInt({ message: ACCURACY_LIMIT })
  @Min(1, { message: ACCURACY_LIMIT })
  @Max(500, { message: ACCURACY_LIMIT })
  maxAccuracyM?: number;
}

/** The form fields of a photo upload (multipart), sent before the file. */
export class PhotoFieldsDto {
  @IsUUID()
  uploadUuid: string;

  /** The plot's layer; absent for a new plot outside every file (then schemeCd). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  layerId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @NotEquals(0)
  schemeCd?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  featureId?: number;

  @Matches(/^[a-z][a-z0-9_]{0,62}$/)
  fieldKey: string;

  @IsOptional()
  @IsISO8601()
  takenAt?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  lon?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(359.999)
  bearing?: number;
}

/** Which files a survey list holds: schemes' layout files, or villages' own files (place code below zero). */
export const PLACE_KINDS = ['scheme', 'village'] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];

/** Filters every survey list takes: status, place, surveyor, received between, words, page. */
export class SurveyListQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsIn(STATUSES)
  status?: (typeof STATUSES)[number];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  schemeCd?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  userId?: number;

  @IsOptional()
  @IsISO8601()
  from?: string;

  @IsOptional()
  @IsISO8601()
  to?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize = 50;
}

export class SubmissionQueryDto extends SurveyListQueryDto {
  /** Only the caller's own submissions (the app's "My submissions"). */
  @IsOptional()
  @IsIn(['true', 'false'])
  mine?: 'true' | 'false';

  /** Only what the caller may review now (status SUBMITTED, made by someone else). */
  @IsOptional()
  @IsIn(['true', 'false'])
  toReview?: 'true' | 'false';

  /** Only surveys on schemes' files, or only on villages' own files. */
  @IsOptional()
  @IsIn(PLACE_KINDS)
  kind?: PlaceKind;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  flag?: string;
}

/** Plot changes: what kind of change. A new plot is either in one of the scheme's files, or outside every file. */
export const PLOT_CHANGES = [
  'NEW_IN_FILE',
  'NEW_OUTSIDE',
  'SPLIT',
  'MERGE',
] as const;

/** The plot changes page: the list filters, and the kind of change. */
export class PlotChangesQueryDto extends SurveyListQueryDto {
  @IsOptional()
  @IsIn(PLOT_CHANGES)
  change?: (typeof PLOT_CHANGES)[number];
}

/** The change report: the submission filters, and one form field. */
export class ChangesQueryDto extends SubmissionQueryDto {
  @IsOptional()
  @Matches(/^[a-z][a-z0-9_]{0,62}$/, { message: 'Unknown field' })
  field?: string;
}

export class LogQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  event?: string;

  /** Words looked for in the person, the event, the reason and the survey number. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  schemeCd?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  userId?: number;

  @IsOptional()
  @IsISO8601()
  from?: string;

  @IsOptional()
  @IsISO8601()
  to?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize = 50;
}

/** The surveyed plots page: one tab at a time (surveyed: approved; pending: not surveyed yet; changed: new, cut, joined and replaced plots), place, search, page. */
export class PlotListQueryDto {
  @IsOptional()
  @IsIn(['surveyed', 'pending', 'changed'])
  tab: 'surveyed' | 'pending' | 'changed' = 'surveyed';

  /** Schemes' files or villages' own files: the two are never listed or counted together (they cover the same ground). */
  @IsOptional()
  @IsIn(PLACE_KINDS)
  kind: PlaceKind = 'scheme';

  /** A zone; on the villages side, the villages lying in its schemes. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  zoneCd?: number;

  /** A scheme; on the villages side, the villages lying in it. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  schemeCd?: number;

  /** Villages side only: one village, by its place code (negative). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Max(-1)
  villageCd?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  layerId?: number;

  /** Surveyed tab only: surveyed between (server time). */
  @IsOptional()
  @IsISO8601()
  from?: string;

  @IsOptional()
  @IsISO8601()
  to?: string;

  /** A plot number, or (surveyed tab) a surveyor's name. */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize = 50;
}

/** Surveyor activity: between from and to (at most 92 days; default the last 7), the surveyor's name, a page. */
export class ActivityQueryDto {
  @IsOptional()
  @IsISO8601()
  from?: string;

  @IsOptional()
  @IsISO8601()
  to?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  pageSize = 50;
}
