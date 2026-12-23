import { Transform } from 'class-transformer';
import { ListQuery } from '../../users/list-page.js';
import {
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

export const FIELD_CODE = /^[A-Za-z0-9_.-]{1,50}$/;
const FIELD_CODE_MESSAGE =
  'must be 1 to 50 letters, digits, dot, underscore or hyphen';
/** A new field's code also needs a letter or digit: a code of dots only ('.', '..') is a dot segment of the URL, so the field could never be edited or deleted. */
const NEW_FIELD_CODE = /^(?=.*[A-Za-z0-9])[A-Za-z0-9_.-]{1,50}$/;

/** What can be changed on a field. Its code names it for good: the code values point at it. */
export class FieldDto {
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  businessName: string;

  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  technicalName: string;

  @Transform(emptyAsAbsent)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  domainCode?: string;
}

export class CreateFieldDto extends FieldDto {
  @Matches(NEW_FIELD_CODE, {
    message: `code ${FIELD_CODE_MESSAGE}, with at least one letter or digit`,
  })
  code: string;
}

/** What can be changed on a code value: the text shown for its code. */
export class CodeValueDto {
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  value: string;
}

export class CreateCodeValueDto extends CodeValueDto {
  @Matches(FIELD_CODE, { message: `fieldCode ${FIELD_CODE_MESSAGE}` })
  fieldCode: string;

  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  code: string;
}

/** A page of a field's code values. The field itself is checked on its own (FieldCodePipe). */
export class CodeValueListQuery extends ListQuery {
  @IsOptional()
  @IsString()
  field?: string;
}
