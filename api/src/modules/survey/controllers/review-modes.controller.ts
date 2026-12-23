import {
  Body,
  Controller,
  Param,
  ParseIntPipe,
  Put,
  Req,
} from '@nestjs/common';
import { Client, type ClientInfo } from '../../auth/decorators/client-info.js';
import type { AuthenticatedRequest } from '../../auth/guards/session-auth.guard.js';
import { ReviewModeDto } from '../dto/survey.dto.js';
import { ReviewModeService } from '../services/review-mode.service.js';

/** Reviewer mode per scheme. */
@Controller('survey/review-modes')
export class ReviewModesController {
  constructor(private readonly modes: ReviewModeService) {}

  @Put(':schemeCd')
  set(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('schemeCd', ParseIntPipe) schemeCd: number,
    @Body() dto: ReviewModeDto,
  ) {
    return this.modes.set(user, client, schemeCd, dto);
  }
}
