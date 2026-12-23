import {
  IsNotEmpty,
  IsString,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';
import { PASSWORD_MAX_LENGTH } from '../utils/limits.js';
import { PasswordOtpRequestDto } from './password-otp-request.dto.js';

export class ChangePasswordDto extends PasswordOtpRequestDto {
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
