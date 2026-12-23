import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { WithDeviceDto } from './device.dto.js';
import { PASSWORD_MAX_LENGTH, USERNAME_MAX_LENGTH } from '../utils/limits.js';

export class LoginDto extends WithDeviceDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(USERNAME_MAX_LENGTH)
  username: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_MAX_LENGTH)
  password: string;
}
