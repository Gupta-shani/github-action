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
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { Client, type ClientInfo } from '../../auth/decorators/client-info.js';
import type { AuthenticatedRequest } from '../../auth/guards/session-auth.guard.js';
import { AssignDto, DataAssignmentQuery } from '../dto/data-assignment.dto.js';
import { DataAssignmentsService } from '../services/data-assignments.service.js';

/** Access is decided per request by the database (see AdminTransaction), on top of the global login guard. */
@Controller('data-assignments')
export class DataAssignmentsController {
  constructor(private readonly assignments: DataAssignmentsService) {}

  @Get()
  list(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: DataAssignmentQuery,
  ) {
    return this.assignments.list(user, client, query);
  }

  /** The whole list, with the same node and search, as CSV. */
  @Get('export.csv')
  async csv(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: DataAssignmentQuery,
    @Res() reply: FastifyReply,
  ) {
    const csv = await this.assignments.csv(user, client, query);
    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header(
        'Content-Disposition',
        'attachment; filename="access-management.csv"',
      )
      .send(csv);
  }

  @Get('options')
  options(@Req() { user }: AuthenticatedRequest, @Client() client: ClientInfo) {
    return this.assignments.options(user, client);
  }

  @Post()
  assign(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() dto: AssignDto,
  ) {
    return this.assignments.assign(user, client, dto);
  }

  @Post(':id/end')
  @HttpCode(HttpStatus.NO_CONTENT)
  end(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.assignments.end(user, client, id);
  }
}
