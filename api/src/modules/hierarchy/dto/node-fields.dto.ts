import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

/** A node code: upper case letters, digits and underscore. */
export const NODE_CODE = /^[A-Z0-9_]{1,50}$/;
export const NODE_CODE_MESSAGE =
  'code may use upper case letters, digits and underscore only (up to 50)';

/** The properties of a node that can be edited. Where it sits in the tree is fixed when it is created. */
export class NodeFieldsDto {
  // Spaces around the name are dropped, so a name of spaces only is empty.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  name: string;

  // The code people use for the node, for example "LKO". Unique among active nodes. Left out, the service makes it from the name. An older code may keep other characters
  // while it is unchanged; a code that is set or changed must follow NODE_CODE (the service checks that on an update).
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/, {
    message:
      'code may use letters, digits, dot, underscore, slash and hyphen (up to 100)',
  })
  userCd?: string;

  // One of the node types of the master data; the service checks that it is one.
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  nodeType: string;
}
