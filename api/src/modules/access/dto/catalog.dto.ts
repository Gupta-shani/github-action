import { Transform, Type } from 'class-transformer';
import { ListQuery } from '../../users/list-page.js';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const trimmed = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
/** An empty field of the form means "none". */
const emptyAsAbsent = ({ value }: { value: unknown }) =>
  value === null || (typeof value === 'string' && value.trim() === '')
    ? undefined
    : typeof value === 'string'
      ? value.trim()
      : value;

const UPPER = /^[A-Z][A-Z0-9_]{0,29}$/;

/** What can be changed on an action. Its code names it for good: permission codes are built from it. */
export class ActionDto {
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name: string;

  @IsBoolean()
  active: boolean;
}

export class CreateActionDto extends ActionDto {
  @Matches(UPPER, {
    message:
      'code must be up to 30 capital letters, digits or underscores, starting with a letter',
  })
  code: string;
}

/** What can be changed on a resource. Its code names it for good: permission codes are built from it. */
export class ResourceDto {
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
}

export class CreateResourceDto extends ResourceDto {
  @Matches(/^[a-z][a-z0-9_]{1,49}$/, {
    message:
      'code must be 2 to 50 small letters, digits or underscores, starting with a letter',
  })
  code: string;
}

/** What can be changed on a permission (an action on a resource). */
export class PermissionDto {
  @Transform(emptyAsAbsent)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsBoolean()
  active: boolean;
}

export class CreatePermissionDto extends PermissionDto {
  @IsInt()
  @Min(1)
  resourceId: number;

  @IsInt()
  @Min(1)
  actionId: number;
}

/** A page of the resources: optionally one resource only. */
export class ResourceListQuery extends ListQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  id?: number;
}

/** A page of the permissions: optionally of one resource only. */
export class PermissionListQuery extends ListQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  resourceId?: number;
}
