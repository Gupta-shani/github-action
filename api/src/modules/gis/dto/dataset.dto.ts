import { Transform, Type } from 'class-transformer';
import { ListQuery } from '../../users/list-page.js';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  EXPORT_FORMATS,
  type ExportFormat,
} from '../services/export.service.js';

const trimmed = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** What describes a GIS file. The same fields arrive as form fields with an upload and as JSON with an edit. */
export class DatasetDto {
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name: string;

  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(2000)
  description?: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && /^\d{1,10}$/.test(value)
      ? Number(value)
      : value,
  )
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  nodeCd: number;

  /** The villages the file lies in. A JSON list, or "1,2,3" as a form field of an upload. */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value
          .split(',')
          .filter((id) => id.trim())
          .map((id) => (/^\d{1,15}$/.test(id.trim()) ? Number(id) : id))
      : value,
  )
  @IsArray({ message: 'Choose at least one village' })
  @ArrayMinSize(1, { message: 'Choose at least one village' })
  @ArrayMaxSize(500)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  villageIds: number[] = [];
}

export class RenameLayerDto {
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name: string;
}

export class ReorderLayersDto {
  @IsInt({ each: true })
  @Min(1, { each: true })
  layerIds: number[];
}

export class ExportDto {
  @IsIn(EXPORT_FORMATS)
  format: ExportFormat;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  /** The filters of the attribute table: { attribute, op, value }. Their content is checked against the layer by the service. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  filters?: unknown[];
}

/** A page of the GIS files screen: optionally of one zone only. */
export class DatasetSearchQuery extends ListQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  zoneCd?: number;
}
