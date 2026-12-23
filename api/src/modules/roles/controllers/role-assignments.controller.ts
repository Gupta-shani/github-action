import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Req,
  Query,
} from '@nestjs/common';
import { Client, type ClientInfo } from '../../auth/decorators/client-info.js';
import type { AuthenticatedRequest } from '../../auth/guards/session-auth.guard.js';
import {
  AssignRoleDto,
  ReasonDto,
  AssignmentListQuery,
} from '../dto/role-assignment.dto.js';
import { RoleAssignmentsService } from '../services/role-assignments.service.js';

/** Access is decided per request by the database (see AdminTransaction), on top of the global login guard. */
@Controller('role-assignments')
export class RoleAssignmentsController {
  constructor(private readonly assignments: RoleAssignmentsService) {}

  @Get()
  list(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: AssignmentListQuery,
  ) {
    return this.assignments.list(user, client, query);
  }

  @Get('options')
  options(@Req() { user }: AuthenticatedRequest, @Client() client: ClientInfo) {
    return this.assignments.options(user, client);
  }

  @Post()
  assign(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() dto: AssignRoleDto,
  ) {
    return this.assignments.assign(user, client, dto);
  }

  @Post(':id/revoke')
  @HttpCode(HttpStatus.NO_CONTENT)
  revoke(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReasonDto,
  ) {
    return this.assignments.revoke(user, client, id, dto.reason);
  }
}
