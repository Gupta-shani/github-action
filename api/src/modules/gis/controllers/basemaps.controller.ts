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
import { ListQuery } from '../../users/list-page.js';
import { Client, type ClientInfo } from '../../auth/decorators/client-info.js';
import type { AuthenticatedRequest } from '../../auth/guards/session-auth.guard.js';
import { BasemapsService } from '../services/basemaps.service.js';
import { BasemapDto } from '../dto/basemap.dto.js';

@Controller('gis/basemaps')
export class BasemapsController {
  constructor(private readonly basemaps: BasemapsService) {}

  /** The active basemaps, for the map of any signed-in user. */
  @Get()
  list() {
    return this.basemaps.list();
  }

  /** One page of every basemap, for the management screen, by words. */
  @Get('all')
  all(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: ListQuery,
  ) {
    return this.basemaps.listAll(user, client, query);
  }

  /** The codes in use and the highest order, for a new basemap. */
  @Get('taken')
  taken(@Req() { user }: AuthenticatedRequest, @Client() client: ClientInfo) {
    return this.basemaps.taken(user, client);
  }

  @Post()
  create(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() dto: BasemapDto,
  ) {
    return this.basemaps.save(user, client, undefined, dto);
  }

  @Put(':id')
  update(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: BasemapDto,
  ) {
    return this.basemaps.save(user, client, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.basemaps.remove(user, client, id);
  }
}
