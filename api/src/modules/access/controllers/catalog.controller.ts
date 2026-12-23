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
import {
  ActionDto,
  CreateActionDto,
  CreatePermissionDto,
  CreateResourceDto,
  PermissionDto,
  PermissionListQuery,
  ResourceDto,
  ResourceListQuery,
} from '../dto/catalog.dto.js';
import { ListQuery } from '../../users/list-page.js';
import { CatalogService } from '../services/catalog.service.js';

/** Access is decided per request by the database (see AdminTransaction), on top of the global login guard. */
@Controller('access')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('actions')
  actions(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: ListQuery,
  ) {
    return this.catalog.actions(user, client, query);
  }

  @Post('actions')
  createAction(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() dto: CreateActionDto,
  ) {
    return this.catalog.createAction(user, client, dto);
  }

  @Patch('actions/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  updateAction(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ActionDto,
  ) {
    return this.catalog.updateAction(user, client, id, dto);
  }

  @Delete('actions/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeAction(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.catalog.removeAction(user, client, id);
  }

  @Get('resources')
  resources(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: ResourceListQuery,
  ) {
    return this.catalog.resources(user, client, query);
  }

  /** Every resource by name, for the resources screen's filter. */
  @Get('resources/choices')
  resourceChoices(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
  ) {
    return this.catalog.resourceChoices(user, client);
  }

  @Post('resources')
  createResource(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() dto: CreateResourceDto,
  ) {
    return this.catalog.createResource(user, client, dto);
  }

  @Patch('resources/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  updateResource(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ResourceDto,
  ) {
    return this.catalog.updateResource(user, client, id, dto);
  }

  @Delete('resources/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeResource(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.catalog.removeResource(user, client, id);
  }

  @Get('permissions')
  permissions(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: PermissionListQuery,
  ) {
    return this.catalog.permissions(user, client, query);
  }

  /** Every resource and every active action, for the permissions screen's filter and form. */
  @Get('permissions/choices')
  permissionChoices(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
  ) {
    return this.catalog.permissionChoices(user, client);
  }

  @Post('permissions')
  createPermission(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() dto: CreatePermissionDto,
  ) {
    return this.catalog.createPermission(user, client, dto);
  }

  @Patch('permissions/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  updatePermission(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: PermissionDto,
  ) {
    return this.catalog.updatePermission(user, client, id, dto);
  }

  @Delete('permissions/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  removePermission(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.catalog.removePermission(user, client, id);
  }
}
