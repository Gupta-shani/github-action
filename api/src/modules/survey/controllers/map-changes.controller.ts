import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { Client, type ClientInfo } from '../../auth/decorators/client-info.js';
import type { AuthenticatedRequest } from '../../auth/guards/session-auth.guard.js';
import {
  CutDto,
  MapChangeDto,
  NewPlotCheckDto,
  NewPlotPlaceDto,
  SnapQueryDto,
} from '../dto/survey.dto.js';
import { MapChangesService } from '../services/map-changes.service.js';
import { SubmissionsService } from '../services/submissions.service.js';

/** Plots changed on the web map (draw, divide, join, reshape): saved without review, by survey_plot.UPDATE. */
@Controller('survey/map-changes')
export class MapChangesController {
  constructor(
    private readonly changes: MapChangesService,
    private readonly submissions: SubmissionsService,
  ) {}

  @Get('rights')
  rights(@Req() { user }: AuthenticatedRequest, @Client() client: ClientInfo) {
    return this.changes.rights(user, client);
  }

  @Get('plots/:layerId/:featureId')
  plot(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('layerId', ParseIntPipe) layerId: number,
    @Param('featureId', ParseIntPipe) featureId: number,
  ) {
    return this.changes.plot(user, client, layerId, featureId);
  }

  @Post('cut')
  @HttpCode(HttpStatus.OK)
  cut(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() dto: CutDto,
  ) {
    return this.changes.cut(user, client, dto);
  }

  @Get('new-plot/fields')
  newPlotFields(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() dto: NewPlotPlaceDto,
  ) {
    return this.changes.newPlotFields(user, client, dto);
  }

  @Post('new-plot/check')
  @HttpCode(HttpStatus.OK)
  checkNewPlot(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() dto: NewPlotCheckDto,
  ) {
    return this.changes.checkNewPlot(user, client, dto);
  }

  @Get('snap')
  snap(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() dto: SnapQueryDto,
  ) {
    return this.changes.snap(user, client, dto);
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  save(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() dto: MapChangeDto,
  ) {
    return this.submissions.changeOnMap(user, client, dto);
  }
}
