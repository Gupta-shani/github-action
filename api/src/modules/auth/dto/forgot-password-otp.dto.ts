import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { USERNAME_MAX_LENGTH } from '../utils/limits.js';

export class ForgotPasswordOtpDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(USERNAME_MAX_LENGTH)
  username: string;
}
