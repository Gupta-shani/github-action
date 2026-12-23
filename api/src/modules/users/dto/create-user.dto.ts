import {
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  PASSWORD_MAX_LENGTH,
  USERNAME_MAX_LENGTH,
} from '../../auth/utils/limits.js';
import { UserFieldsDto } from './user-fields.dto.js';

export class CreateUserDto extends UserFieldsDto {
  @IsString()
  @MinLength(3)
  @MaxLength(USERNAME_MAX_LENGTH)
  @Matches(/^[a-z0-9][a-z0-9._-]*$/i, {
    message: 'username may use letters, digits, dot, underscore and hyphen',
  })
  username: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_MAX_LENGTH)
  password: string;
}
