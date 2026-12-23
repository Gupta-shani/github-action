import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { Client, type ClientInfo } from '../../auth/decorators/client-info.js';
import type { AuthenticatedRequest } from '../../auth/guards/session-auth.guard.js';
import { CreateNodeDto } from '../dto/create-node.dto.js';
import { NodeFieldsDto } from '../dto/node-fields.dto.js';
import { ProjectListQuery } from '../dto/project-list.dto.js';
import { HierarchyService } from '../services/hierarchy.service.js';
import { NodeCdPipe } from '../pipes/node-cd.pipe.js';

/** Access is decided per request by the database (see AdminTransaction), on top of the global login guard. */
@Controller('hierarchy/nodes')
export class HierarchyController {
  constructor(private readonly hierarchy: HierarchyService) {}

  @Get()
  list(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query('parent', new NodeCdPipe()) parent?: number,
  ) {
    return this.hierarchy.list(user, client, parent);
  }

  /** The authority and the zones, for the zone filter and the form. */
  @Get('top')
  top(@Req() { user }: AuthenticatedRequest, @Client() client: ClientInfo) {
    return this.hierarchy.top(user, client);
  }

  /** One page of the schemes, by zone and words. */
  @Get('projects')
  projects(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: ProjectListQuery,
  ) {
    return this.hierarchy.projects(user, client, query);
  }

  @Post()
  create(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() dto: CreateNodeDto,
  ) {
    return this.hierarchy.create(user, client, dto);
  }

  @Patch(':cd')
  @HttpCode(HttpStatus.NO_CONTENT)
  update(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('cd', new NodeCdPipe()) cd: number,
    @Body() dto: NodeFieldsDto,
  ) {
    return this.hierarchy.update(user, client, cd, dto);
  }

  @Post(':cd/deactivate')
  @HttpCode(HttpStatus.NO_CONTENT)
  deactivate(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('cd', new NodeCdPipe()) cd: number,
  ) {
    return this.hierarchy.deactivate(user, client, cd);
  }
}
