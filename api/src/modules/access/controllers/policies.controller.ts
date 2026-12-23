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
import { ReasonDto } from '../../roles/dto/role-assignment.dto.js';
import {
  CreatePolicyDto,
  PolicyListQuery,
  PolicyVersionDto,
} from '../dto/policy.dto.js';
import { PoliciesService } from '../services/policies.service.js';

/** Access is decided per request by the database (see AdminTransaction), on top of the global login guard. */
@Controller('policies')
export class PoliciesController {
  constructor(private readonly policies: PoliciesService) {}

  @Get()
  list(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: PolicyListQuery,
  ) {
    return this.policies.list(user, client, query);
  }

  @Get('options')
  options(@Req() { user }: AuthenticatedRequest, @Client() client: ClientInfo) {
    return this.policies.options(user, client);
  }

  @Post()
  create(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() dto: CreatePolicyDto,
  ) {
    return this.policies.create(user, client, dto);
  }

  @Post(':id/versions')
  addVersion(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: PolicyVersionDto,
  ) {
    return this.policies.addVersion(user, client, id, dto);
  }

  @Post('versions/:id/retire')
  @HttpCode(HttpStatus.NO_CONTENT)
  retire(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReasonDto,
  ) {
    return this.policies.retire(user, client, id, dto.reason);
  }
}
