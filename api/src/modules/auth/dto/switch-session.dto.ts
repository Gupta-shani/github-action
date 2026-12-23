import { IsInt, Min, ValidateIf } from 'class-validator';
import { WithDeviceDto } from './device.dto.js';

/** The role and place a signed-in user switches to. A null place means every place of the user. */
export class SwitchSessionDto extends WithDeviceDto {
  @IsInt()
  @Min(1)
  assignmentId: number;

  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  placeId: number | null;
}
