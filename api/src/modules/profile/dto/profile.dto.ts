import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';
import { normalizeMobile } from '../../auth/utils/mobile.js';
import { PASSWORD_MAX_LENGTH } from '../../auth/utils/limits.js';

const trimmed = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** What a signed-in user changes about themselves on My profile (the mobile number has its own two steps). */
export class ProfileFieldsDto {
  @Transform(trimmed)
  @IsString()
  @IsNotEmpty({ message: 'Enter your full name' })
  @MaxLength(100, { message: 'The full name can be at most 100 characters' })
  fullName: string;

  /** Empty removes the email. */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsOptional()
  @IsEmail(
    {},
    { message: 'Enter a valid email address, like name@example.com' },
  )
  @MaxLength(254)
  email?: string;

  @Transform(trimmed)
  @IsString()
  @IsNotEmpty({ message: 'Enter your designation' })
  @MaxLength(100, { message: 'The designation can be at most 100 characters' })
  designation: string;
}

/** A new mobile number, step one: the current password, and the number the OTP goes to. */
export class MobileOtpRequestDto {
  // "+91 98765 43210" is accepted and kept as the 10 digits, as on the Users screen.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? (normalizeMobile(value) ?? value) : value,
  )
  @Matches(/^[6-9]\d{9}$/, { message: 'Enter a valid 10-digit mobile number' })
  mobile: string;

  @IsString()
  @IsNotEmpty({ message: 'Enter your current password' })
  @MaxLength(PASSWORD_MAX_LENGTH)
  currentPassword: string;
}

/** Step two: the OTP sent to the new number. */
export class ChangeMobileDto {
  @IsString()
  @Length(43, 43)
  otpToken: string;

  @Matches(/^\d{6}$/, { message: 'The OTP is 6 digits' })
  otp: string;
}
