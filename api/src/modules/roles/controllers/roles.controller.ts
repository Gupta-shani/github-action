import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { Client, type ClientInfo } from '../../auth/decorators/client-info.js';
import type { AuthenticatedRequest } from '../../auth/guards/session-auth.guard.js';
import { CreateRoleDto, RoleDto } from '../dto/role.dto.js';
import { RolesService } from '../services/roles.service.js';
import { ListQuery } from '../../users/list-page.js';

/** Access is decided per request by the database (see AdminTransaction), on top of the global login guard. */
@Controller('roles')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get()
  list(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: ListQuery,
  ) {
    return this.roles.list(user, client, query);
  }

  @Get(':id/users')
  users(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
    @Query() query: ListQuery,
  ) {
    return this.roles.users(user, client, id, query);
  }

  @Get('permissions')
  permissions(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
  ) {
    return this.roles.permissions(user, client);
  }

  @Post()
  create(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() dto: CreateRoleDto,
  ) {
    return this.roles.create(user, client, dto);
  }

  @Patch(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  update(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RoleDto,
  ) {
    return this.roles.update(user, client, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.roles.remove(user, client, id);
  }
}
