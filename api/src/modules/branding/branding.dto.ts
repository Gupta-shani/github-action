import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';

/** Empty text means "use the built-in default" (stored as NULL). */
const blankIsNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;

/** The names on Master data -> Portal branding. Each may be left empty: the default shows (Hindi empty: the English one). */
export class BrandingNamesDto {
  @Transform(blankIsNull)
  @IsOptional()
  @IsString()
  @MaxLength(60, { message: 'The portal name can be at most 60 characters' })
  portalName?: string | null;

  @Transform(blankIsNull)
  @IsOptional()
  @IsString()
  @MaxLength(60, {
    message: 'The Hindi portal name can be at most 60 characters',
  })
  portalNameHi?: string | null;

  @Transform(blankIsNull)
  @IsOptional()
  @IsString()
  @MaxLength(150, {
    message: 'The authority name can be at most 150 characters',
  })
  authorityName?: string | null;

  @Transform(blankIsNull)
  @IsOptional()
  @IsString()
  @MaxLength(150, {
    message: 'The Hindi authority name can be at most 150 characters',
  })
  authorityNameHi?: string | null;
}
