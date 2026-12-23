import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

const trimmed = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** What describes a village. Sent as form fields, before the boundary file. */
export class VillageDto {
  /** A tehsil code of the master data (field GIS002). */
  @Transform(trimmed)
  @IsString()
  @MinLength(1, { message: 'Choose the tehsil of the village' })
  @MaxLength(50)
  tehsilCode = '';

  @Transform(trimmed)
  @IsString()
  @MinLength(1, { message: 'Enter the name of the village' })
  @MaxLength(200)
  name = '';

  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(2000)
  description?: string;
}
