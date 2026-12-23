import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/**
 * What the browser says about itself at login. It is kept with the session as a record of the device; nothing is decided
 * from it, because a browser can report anything. Every field is optional: browsers differ in what they expose.
 */
export class DeviceDto {
  /** A random id the browser keeps, so later logins from the same browser can be told apart from a new one. */
  @IsOptional()
  @Matches(/^[0-9a-f]{32}$/)
  deviceId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(35)
  language?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000)
  screenWidth?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000)
  screenHeight?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000)
  viewportWidth?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000)
  viewportHeight?: number;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  orientation?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(32)
  pixelRatio?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(4096)
  cpuCores?: number;

  /** Gigabytes, as rounded by the browser. */
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(4096)
  deviceMemory?: number;

  /** "4g", "3g", ... as estimated by the browser. */
  @IsOptional()
  @IsString()
  @MaxLength(16)
  connectionType?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100_000)
  downlinkMbps?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(600_000)
  rttMs?: number;

  @IsOptional()
  @IsBoolean()
  webgl?: boolean;

  /** From the browser's client hints: the real OS version and the device model, which the user agent no longer carries. */
  @IsOptional()
  @IsString()
  @MaxLength(32)
  platformVersion?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  model?: string;
}

/** A request that may end in a new session, so it carries the device description. */
export class WithDeviceDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => DeviceDto)
  device?: DeviceDto;
}
