import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const trimmed = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
/** An empty text field of the form means "none". */
const emptyAsAbsent = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() === ''
    ? undefined
    : typeof value === 'string'
      ? value.trim()
      : value;

const HTTPS_URL = /^https:\/\/\S+$/;

export class BasemapDto {
  @Matches(/^[a-z][a-z0-9_]{1,40}$/, {
    message: 'code must be lower case letters, digits and underscore',
  })
  code: string;

  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name: string;

  @IsIn(['XYZ', 'TERRAIN'])
  kind: 'XYZ' | 'TERRAIN';

  // https only: a map tile over plain http would be blocked by the browser on a secure page, and could be altered on the way.
  @Transform(trimmed)
  @Matches(HTTPS_URL, { message: 'url must be an https address' })
  @MaxLength(1000)
  url: string;

  @Transform(emptyAsAbsent)
  @IsOptional()
  @Matches(HTTPS_URL, { message: 'overlayUrl must be an https address' })
  @MaxLength(1000)
  overlayUrl?: string;

  @Transform(trimmed)
  @IsString()
  @MaxLength(300)
  attribution: string;

  @IsIn(['STREET', 'SATELLITE', 'TERRAIN', 'OTHER'])
  category: string;

  @IsIn([256, 512])
  tileSize: number;

  @IsInt()
  @Min(1)
  @Max(24)
  maxZoom: number;

  @IsOptional()
  @IsIn(['terrarium', 'mapbox'])
  encoding?: string;

  @IsBoolean()
  isDefault: boolean;

  @IsBoolean()
  isActive: boolean;

  @IsInt()
  @Min(0)
  @Max(100000)
  sortOrder: number;
}
