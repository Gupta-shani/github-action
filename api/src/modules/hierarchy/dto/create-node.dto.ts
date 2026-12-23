import { IsInt, IsOptional, Matches, Max, Min } from 'class-validator';
import { NodeFieldsDto } from './node-fields.dto.js';

export class CreateNodeDto extends NodeFieldsDto {
  /** The node to create under. Left out, the node becomes a top-level node (level 1). */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  parentCd?: number;

  /** Only for a top-level node; every other node belongs to the module of its parent. */
  @IsOptional()
  @Matches(/^[A-Z][A-Z0-9_]{1,49}$/, {
    message: 'moduleCd must be upper case letters, digits and underscore',
  })
  moduleCd?: string;
}
