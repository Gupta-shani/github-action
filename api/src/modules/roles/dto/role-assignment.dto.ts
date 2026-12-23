import { Transform, Type } from 'class-transformer';
import { ListQuery } from '../../users/list-page.js';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const trimmed = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const emptyAsAbsent = ({ value }: { value: unknown }) =>
  value === '' || value === null ? undefined : value;

/** Why something is done. It is kept with the row for good. */
export class ReasonDto {
  @Transform(trimmed)
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason: string;
}

/** A role for a user. It starts at once, and works where the user is placed on the Access management screen. */
export class AssignRoleDto extends ReasonDto {
  @IsInt()
  @Min(1)
  userId: number;

  @IsInt()
  @Min(1)
  roleId: number;

  /** The last moment of the assignment; absent = no end. */
  @Transform(emptyAsAbsent)
  @IsOptional()
  @IsISO8601()
  until?: string;
}

/** Which assignments the list shows: a status, a page of users, and optionally one user only. */
export class AssignmentListQuery extends ListQuery {
  @IsOptional()
  @IsIn(['ACTIVE', 'REVOKED'])
  status: 'ACTIVE' | 'REVOKED' = 'ACTIVE';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;
}

/** A page of the access review; `unused` keeps the users who have not signed in for STALE_DAYS days, or never. */
export class AccessReviewQuery extends ListQuery {
  @Transform(
    ({ value }: { value: unknown }) => value === 'true' || value === true,
  )
  @IsOptional()
  @IsBoolean()
  unused = false;
}
