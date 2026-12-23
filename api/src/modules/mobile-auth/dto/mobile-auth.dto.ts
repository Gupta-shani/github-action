import { Type } from 'class-transformer';
import {
  IsDefined,
  IsInt,
  IsJWT,
  IsNotEmpty,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  PASSWORD_MAX_LENGTH,
  USERNAME_MAX_LENGTH,
} from '../../auth/utils/limits.js';

/** 16 random bytes in hex, made once when the app is installed and kept in the phone's secure storage. */
const DEVICE_ID = /^[0-9a-f]{32}$/;
const DEVICE_ID_MESSAGE =
  'deviceId must be 32 lower-case hexadecimal characters';
/** An opaque token of 32 random bytes, base64url. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/**
 * The phone. The session is bound to deviceId: a refresh token only works from the device that signed in. The operating
 * system and the app version are read from the user agent ("GISPortal/<version> (Linux; Android 14; <model>) Mobile").
 */
export class MobileDeviceDto {
  @Matches(DEVICE_ID, { message: DEVICE_ID_MESSAGE })
  deviceId: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  model?: string;

  /** The operating system version as the app reads it (the user agent may round it). */
  @IsOptional()
  @IsString()
  @MaxLength(32)
  platformVersion?: string;
}

class WithMobileDeviceDto {
  @IsDefined({ message: 'device is required' })
  @ValidateNested()
  @Type(() => MobileDeviceDto)
  device: MobileDeviceDto;
}

export class MobileLoginDto extends WithMobileDeviceDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(USERNAME_MAX_LENGTH)
  username: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(PASSWORD_MAX_LENGTH)
  password: string;
}

/** Sign-in, step two: the OTP sent to the registered mobile. */
export class MobileLoginOtpDto extends WithMobileDeviceDto {
  @IsString()
  @Length(43, 43, { message: 'otpToken is not valid' })
  otpToken: string;

  @Matches(/^\d{6}$/, { message: 'The OTP is 6 digits' })
  otp: string;
}

export class MobileSelectDto extends WithMobileDeviceDto {
  @IsJWT()
  selectionToken: string;

  @IsInt()
  @Min(1)
  assignmentId: number;
}

export class MobileRefreshDto {
  @Matches(TOKEN, { message: 'refreshToken is not valid' })
  refreshToken: string;

  @Matches(DEVICE_ID, { message: DEVICE_ID_MESSAGE })
  deviceId: string;
}
