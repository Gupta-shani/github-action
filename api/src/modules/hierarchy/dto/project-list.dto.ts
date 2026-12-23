import { Type } from 'class-transformer';
import { IsInt, IsOptional, Min } from 'class-validator';
import { ListQuery } from '../../users/list-page.js';

/** A page of the schemes (Projects): optionally of one zone only. */
export class ProjectListQuery extends ListQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  zoneCd?: number;
}
