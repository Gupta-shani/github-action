import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

const trimmed = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
/** An empty text field of the form means "none". */
const emptyAsAbsent = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || undefined : value;

/** A permission as the database names it: resource code, a dot, action code ("gis_file.VIEW"). */
const PERMISSION = /^[a-z_][a-z0-9_]*\.[A-Z_]+$/;

/** What can be changed on a role. Its code names it for good: access policies match on it. */
export class RoleDto {
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name: string;

  @Transform(emptyAsAbsent)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsBoolean()
  active: boolean;

  @IsArray()
  @ArrayMaxSize(1000)
  @ArrayUnique()
  @Matches(PERMISSION, {
    each: true,
    message: 'permissions must be codes such as gis_file.VIEW',
  })
  permissions: string[];
}

export class CreateRoleDto extends RoleDto {
  @Matches(/^[A-Z][A-Z0-9_]{1,49}$/, {
    message:
      'code must be 2 to 50 capital letters, digits or underscores, starting with a letter',
  })
  code: string;
}
