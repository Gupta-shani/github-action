import { IsString, Length, Matches } from 'class-validator';
import { WithDeviceDto } from './device.dto.js';

/** Sign-in, step two: the OTP sent to the registered mobile after a right username and password. */
export class LoginOtpDto extends WithDeviceDto {
  @IsString()
  @Length(43, 43, { message: 'otpToken is not valid' })
  otpToken: string;

  @Matches(/^\d{6}$/, { message: 'The OTP is 6 digits' })
  otp: string;
}
