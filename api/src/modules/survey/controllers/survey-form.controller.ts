import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { Client, type ClientInfo } from '../../auth/decorators/client-info.js';
import type { AuthenticatedRequest } from '../../auth/guards/session-auth.guard.js';
import {
  FormDraftDto,
  FormTypeQueryDto,
  MapColoursDto,
} from '../dto/survey.dto.js';
import { SurveyFormService } from '../services/survey-form.service.js';

/**
 * The two survey forms (?type=SCHEME, the default, or VILLAGE): the app reads the published version of the survey's type;
 * the form builder edits a draft of each and publishes it.
 */
@Controller('survey/form')
export class SurveyFormController {
  constructor(private readonly forms: SurveyFormService) {}

  @Get()
  overview(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() { type }: FormTypeQueryDto,
  ) {
    return this.forms.overview(user, client, type);
  }

  @Get('published')
  published(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() { type }: FormTypeQueryDto,
  ) {
    return this.forms.version(user, client, type, 'published');
  }

  @Get('versions/:version')
  version(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('version', ParseIntPipe) version: number,
    @Query() { type }: FormTypeQueryDto,
  ) {
    return this.forms.version(user, client, type, version);
  }

  @Get('attributes')
  attributes(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
  ) {
    return this.forms.attributes(user, client);
  }

  @Get('colours')
  colours(@Req() { user }: AuthenticatedRequest, @Client() client: ClientInfo) {
    return this.forms.colours(user, client);
  }

  @Put('colours')
  saveColours(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() dto: MapColoursDto,
  ) {
    return this.forms.saveColours(user, client, dto);
  }

  @Put('draft')
  saveDraft(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() { type }: FormTypeQueryDto,
    @Body() dto: FormDraftDto,
  ) {
    return this.forms.saveDraft(user, client, type, dto);
  }

  @Post('draft/publish')
  @HttpCode(HttpStatus.OK)
  publish(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() { type }: FormTypeQueryDto,
  ) {
    return this.forms.publish(user, client, type);
  }

  @Delete('draft')
  @HttpCode(HttpStatus.NO_CONTENT)
  discard(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() { type }: FormTypeQueryDto,
  ) {
    return this.forms.discardDraft(user, client, type);
  }
}
