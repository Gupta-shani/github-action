import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { ListQuery } from '../../users/list-page.js';

/** A user for a zone or a Project. A zone covers every Project under it. */
export class AssignDto {
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  userId: number;

  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  nodeCd: number;
}

/** A page of the list; `node` narrows it to the users who work there: placed at that node, below it or above it. */
export class DataAssignmentQuery extends ListQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  node?: number;
}
