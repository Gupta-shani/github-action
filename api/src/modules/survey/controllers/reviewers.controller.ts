import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { Client, type ClientInfo } from '../../auth/decorators/client-info.js';
import type { AuthenticatedRequest } from '../../auth/guards/session-auth.guard.js';
import {
  ReviewerAddDto,
  ReviewerBulkDto,
  ReviewerCandidatesQueryDto,
  ReviewerReasonDto,
  ReviewerSchemesQueryDto,
} from '../dto/survey.dto.js';
import { ReviewersService } from '../services/reviewers.service.js';

/** Who may review each scheme's surveys. Seeing needs survey_review_mode.VIEW at the scheme, changing needs survey_review_mode.UPDATE. */
@Controller('survey/reviewers')
export class ReviewersController {
  constructor(private readonly reviewers: ReviewersService) {}

  @Get('zones')
  zones(@Req() { user }: AuthenticatedRequest, @Client() client: ClientInfo) {
    return this.reviewers.zones(user, client);
  }

  @Get('people')
  people(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() { q }: ReviewerCandidatesQueryDto,
  ) {
    return this.reviewers.people(user, client, q);
  }

  @Get('schemes')
  schemes(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: ReviewerSchemesQueryDto,
  ) {
    return this.reviewers.schemes(user, client, query);
  }

  @Get('schemes/:schemeCd')
  scheme(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('schemeCd', ParseIntPipe) schemeCd: number,
  ) {
    return this.reviewers.scheme(user, client, schemeCd);
  }

  @Get('schemes/:schemeCd/candidates')
  candidates(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('schemeCd', ParseIntPipe) schemeCd: number,
    @Query() { q }: ReviewerCandidatesQueryDto,
  ) {
    return this.reviewers.candidates(user, client, schemeCd, q);
  }

  @Post('schemes/:schemeCd')
  add(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('schemeCd', ParseIntPipe) schemeCd: number,
    @Body() dto: ReviewerAddDto,
  ) {
    return this.reviewers.add(user, client, schemeCd, dto);
  }

  @Delete('schemes/:schemeCd/:userId')
  remove(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('schemeCd', ParseIntPipe) schemeCd: number,
    @Param('userId', ParseIntPipe) userId: number,
    @Query() { reason }: ReviewerReasonDto,
  ) {
    return this.reviewers.remove(user, client, schemeCd, userId, reason);
  }

  @Post('bulk/preview')
  @HttpCode(200)
  preview(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() dto: ReviewerBulkDto,
  ) {
    return this.reviewers.preview(user, client, dto);
  }

  @Post('bulk')
  assign(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() dto: ReviewerBulkDto,
  ) {
    return this.reviewers.assign(user, client, dto);
  }
}
