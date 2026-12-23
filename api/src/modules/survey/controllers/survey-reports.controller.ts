import {
  BadRequestException,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { Client, type ClientInfo } from '../../auth/decorators/client-info.js';
import type { AuthenticatedRequest } from '../../auth/guards/session-auth.guard.js';
import {
  ActivityQueryDto,
  ChangesQueryDto,
  LogQueryDto,
  PlotChangesQueryDto,
  PlotListQueryDto,
} from '../dto/survey.dto.js';
import { SurveyReportsService } from '../services/survey-reports.service.js';
import { SurveyedPlotsService } from '../services/surveyed-plots.service.js';

const DAY_MS = 86_400_000;

/** Survey reports: the change report (and its CSV), surveyor activity, the survey log. */
@Controller('survey/reports')
export class SurveyReportsController {
  constructor(
    private readonly reports: SurveyReportsService,
    private readonly plots: SurveyedPlotsService,
  ) {}

  /** Surveyed plots (approved) or plots not surveyed yet, one row per plot. */
  @Get('plots')
  plotList(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: PlotListQueryDto,
  ) {
    return this.plots.list(user, client, query);
  }

  /** The plots not surveyed yet, as CSV. */
  @Get('plots.csv')
  async plotListCsv(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: PlotListQueryDto,
    @Res() reply: FastifyReply,
  ) {
    const csv = await this.plots.csv(user, client, query);
    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header(
        'Content-Disposition',
        'attachment; filename="plots-not-surveyed.csv"',
      )
      .send(csv);
  }

  /** The surveyed plots as Excel, with their photos in the cells. */
  @Get('plots.xlsx')
  async plotListXlsx(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: PlotListQueryDto,
    @Res() reply: FastifyReply,
  ) {
    const xlsx = await this.plots.xlsx(user, client, query);
    return reply
      .header(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      )
      .header(
        'Content-Disposition',
        'attachment; filename="surveyed-data.xlsx"',
      )
      .send(xlsx);
  }

  /** One plot's page: approved values (without columns hidden from the caller), photos, history. */
  @Get('plots/:layerId/:featureId')
  plot(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('layerId', ParseIntPipe) layerId: number,
    @Param('featureId', ParseIntPipe) featureId: number,
  ) {
    return this.plots.plot(user, client, layerId, featureId);
  }

  @Get('changes')
  changes(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: ChangesQueryDto,
  ) {
    return this.reports.changes(user, client, query, query.field);
  }

  @Get('changes.csv')
  async changesCsv(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: ChangesQueryDto,
    @Res() reply: FastifyReply,
  ) {
    const csv = await this.reports.changesCsv(user, client, query, query.field);
    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header(
        'Content-Disposition',
        'attachment; filename="survey-changes.csv"',
      )
      .send(csv);
  }

  /** Every plot a surveyor added, divided or joined. */
  @Get('plot-changes')
  plotChanges(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: PlotChangesQueryDto,
  ) {
    return this.reports.plotChanges(user, client, query);
  }

  @Get('plot-changes.csv')
  async plotChangesCsv(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: PlotChangesQueryDto,
    @Res() reply: FastifyReply,
  ) {
    const csv = await this.reports.plotChangesCsv(user, client, query);
    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header(
        'Content-Disposition',
        'attachment; filename="survey-plot-changes.csv"',
      )
      .send(csv);
  }

  /** Per surveyor per day, between from and to (at most 92 days; default the last 7), a page at a time. */
  @Get('activity')
  activity(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: ActivityQueryDto,
  ) {
    const end = query.to ? Date.parse(query.to) : Date.now() + DAY_MS;
    const start = query.from ? Date.parse(query.from) : end - 8 * DAY_MS;
    if (
      Number.isNaN(start) ||
      Number.isNaN(end) ||
      end <= start ||
      end - start > 92 * DAY_MS
    ) {
      throw new BadRequestException('Choose a period of at most 92 days');
    }
    return this.reports.activity(
      user,
      client,
      new Date(start).toISOString(),
      new Date(end).toISOString(),
      query,
    );
  }

  @Get('log')
  log(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: LogQueryDto,
  ) {
    return this.reports.log(user, client, query);
  }
}
