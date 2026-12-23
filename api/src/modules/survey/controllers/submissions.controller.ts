import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  ValidationPipe,
} from '@nestjs/common';
import { Client, type ClientInfo } from '../../auth/decorators/client-info.js';
import type { AuthenticatedRequest } from '../../auth/guards/session-auth.guard.js';
import {
  ReviewDto,
  SubmissionQueryDto,
  SubmitSurveyDto,
} from '../dto/survey.dto.js';
import { PhotosService } from '../services/photos.service.js';
import { SubmissionsService } from '../services/submissions.service.js';

const checkBody = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** What the caller was told, in words. */
const refusal = (error: HttpException): string => {
  const answer = error.getResponse();
  const message =
    typeof answer === 'object' && answer !== null && 'message' in answer
      ? answer.message
      : error.message;
  return Array.isArray(message) ? message.join('. ') : String(message);
};

/** Survey submissions from the app and the web; review on both. */
@Controller('survey')
export class SubmissionsController {
  constructor(
    private readonly submissions: SubmissionsService,
    private readonly photos: PhotosService,
  ) {}

  /**
   * A Submit. Sending the same clientUuid again answers with the first result (offline sync may resend). A refused survey
   * (4xx), its body included, leaves none of its uploaded photos stored: the body is checked here (with the same rules
   * as every other body) so that a refusal of the body itself is caught too.
   */
  @Post('submissions')
  @HttpCode(HttpStatus.OK)
  async submit(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() body: Record<string, unknown>,
  ) {
    try {
      const dto = (await checkBody.transform(body, {
        type: 'body',
        metatype: SubmitSurveyDto,
      })) as SubmitSurveyDto;
      return await this.submissions.submit(user, client, dto);
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() < 500) {
        const photos = Array.isArray(body?.photoUuids)
          ? body.photoUuids.filter(
              (id): id is string => typeof id === 'string' && UUID.test(id),
            )
          : [];
        await this.photos.discardUnsent(user, client, photos, refusal(error));
      }
      throw error;
    }
  }

  @Get('submissions')
  list(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: SubmissionQueryDto,
  ) {
    return this.submissions.list(user, client, query);
  }

  @Get('submissions/:id')
  detail(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.submissions.detail(user, client, id);
  }

  @Post('submissions/:id/review')
  @HttpCode(HttpStatus.OK)
  review(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReviewDto,
  ) {
    return this.submissions.review(user, client, id, dto);
  }

  /** A plot as the form opens it. A plot drawn in a survey has an id above 10^12. */
  @Get('plots/:layerId/:featureId')
  plot(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('layerId', ParseIntPipe) layerId: number,
    @Param('featureId', ParseIntPipe) featureId: number,
  ) {
    return this.submissions.plot(user, client, layerId, featureId);
  }
}
