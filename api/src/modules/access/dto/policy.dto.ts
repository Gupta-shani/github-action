import { Transform, Type } from 'class-transformer';
import { ListQuery } from '../../users/list-page.js';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsObject,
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
const emptyAsAbsent = ({ value }: { value: unknown }) =>
  value === null || (typeof value === 'string' && value.trim() === '')
    ? undefined
    : typeof value === 'string'
      ? value.trim()
      : value;

/** A policy and what it is aimed at. None of this can be changed later: a different aim is a different policy. */
export class CreatePolicyDto {
  @Matches(/^[A-Z][A-Z0-9_]{1,49}$/, {
    message:
      'code must be 2 to 50 capital letters, digits or underscores, starting with a letter',
  })
  code: string;

  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name: string;

  @Transform(emptyAsAbsent)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  /** DENY refuses when the rule is true, REQUIRE refuses unless it is true. */
  @IsIn(['DENY', 'REQUIRE'])
  effect: 'DENY' | 'REQUIRE';

  /** The permission it applies to ("gis_file.EXPORT"); absent = every permission. */
  @Transform(emptyAsAbsent)
  @IsOptional()
  @Matches(/^[a-z_][a-z0-9_]*\.[A-Z_]+$/, {
    message: 'permission must be a code such as gis_file.VIEW',
  })
  permission?: string;

  @Transform(emptyAsAbsent)
  @IsOptional()
  @IsInt()
  @Min(1)
  roleId?: number;

  @Transform(emptyAsAbsent)
  @IsOptional()
  @IsInt()
  @Min(1)
  userId?: number;

  @Transform(emptyAsAbsent)
  @IsOptional()
  @IsInt()
  @Min(1)
  nodeCd?: number;
}

/** A new version of a policy's rule. It is the rule in force as soon as it is saved. */
export class PolicyVersionDto {
  /** The rule, in the grammar the database checks: {"all"|"any": [...]}, {"not": ...} or {"attr","op","value"|"ref"}. */
  @IsObject()
  condition: Record<string, unknown>;

  /** Columns to hide from the answer while the policy lets the request through. */
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique()
  @Matches(/^[a-z_][a-z0-9_]*$/, {
    each: true,
    message: 'maskColumns must be column names',
  })
  maskColumns: string[];

  /** The most rows one answer may carry. */
  @Transform(emptyAsAbsent)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000000)
  maxRows?: number;

  @Transform(trimmed)
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason: string;
}

/** A page of the policies: optionally one policy only. */
export class PolicyListQuery extends ListQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  id?: number;
}
