import {
  IsNotEmpty,
  IsString,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';
import { PASSWORD_MAX_LENGTH } from '../utils/limits.js';
import { ForgotPasswordOtpDto } from './forgot-password-otp.dto.js';

export class ForgotPasswordDto extends ForgotPasswordOtpDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_MAX_LENGTH)
  newPassword: string;

  // 32 random bytes as base64url.
  @IsString()
  @Length(43, 43)
  otpToken: string;

  @Matches(/^\d{6}$/, { message: 'otp must be 6 digits' })
  otp: string;
}
