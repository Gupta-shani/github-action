import { Transform } from 'class-transformer';
import { normalizeMobile } from '../../auth/utils/mobile.js';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

/** The profile fields an administrator can set. Username and password belong to the create and reset requests. */
export class UserFieldsDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  fullName: string;

  // Must be a number the OTP can reach. "+91 98765 43210" is accepted and stored as the 10 digits.
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? (normalizeMobile(value) ?? value) : value,
  )
  @Matches(/^[6-9]\d{9}$/, {
    message: 'mobile must be a valid 10-digit Indian mobile number',
  })
  mobile: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  employeeCode?: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  designation: string;
}
