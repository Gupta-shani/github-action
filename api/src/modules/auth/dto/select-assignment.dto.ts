import { IsInt, IsJWT, Min } from 'class-validator';
import { WithDeviceDto } from './device.dto.js';

export class SelectAssignmentDto extends WithDeviceDto {
  @IsJWT()
  selectionToken: string;

  @IsInt()
  @Min(1)
  assignmentId: number;
}
