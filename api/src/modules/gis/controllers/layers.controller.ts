import {
  BadRequestException,
  Body,
  Controller,
  DefaultValuePipe,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { Throttle } from '../../auth/guards/api-throttle.guard.js';
import { Client, type ClientInfo } from '../../auth/decorators/client-info.js';
import type { AuthenticatedRequest } from '../../auth/guards/session-auth.guard.js';
import {
  ExportDto,
  RenameLayerDto,
  ReorderLayersDto,
} from '../dto/dataset.dto.js';
import { ExportService } from '../services/export.service.js';
import { LayersService, MAX_TILE_LAYERS } from '../services/layers.service.js';
import { sendCached } from '../utils/send-cached.js';

const MAX_PAGE = 500;
const MAX_TILE_PROPS = 40;
/** The fonts the tile server holds (api/fonts). */
const MAP_FONTS = ['Noto Sans Regular', 'Noto Sans Bold'];

/** Layers on the map: list, style, order, tiles, attribute table, feature information, export. */
@Controller('gis/layers')
export class LayersController {
  constructor(
    private readonly layers: LayersService,
    private readonly exports: ExportService,
  ) {}

  /** The map asks again every 20 seconds: with its ETag, an unchanged list is a 304. */
  @Get()
  async list(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Res() reply: FastifyReply,
    @Headers('if-none-match') ifNoneMatch?: string,
  ) {
    return sendCached(reply, await this.layers.list(user, client), ifNoneMatch);
  }

  @Put('order')
  @HttpCode(HttpStatus.NO_CONTENT)
  reorder(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() dto: ReorderLayersDto,
  ) {
    if (
      dto.layerIds.length === 0 ||
      dto.layerIds.length > 1000 ||
      new Set(dto.layerIds).size !== dto.layerIds.length
    ) {
      throw new BadRequestException('layerIds must list each layer once');
    }
    return this.layers.reorder(user, client, dto.layerIds);
  }

  @Patch(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  rename(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RenameLayerDto,
  ) {
    return this.layers.rename(user, client, id, dto.name);
  }

  @Put(':id/style')
  saveStyle(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
    @Body() style: unknown,
  ) {
    return this.layers.saveStyle(user, client, id, style);
  }

  @Delete(':id/style')
  resetStyle(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.layers.resetStyle(user, client, id);
  }

  @Get(':id/stats')
  stats(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
    @Query('attribute') attribute = '',
    @Query('classes', new DefaultValuePipe(5), ParseIntPipe) classes: number,
  ) {
    if (classes < 2 || classes > 12) {
      throw new BadRequestException('classes must be from 2 to 12');
    }
    return this.layers.attributeStats(user, client, id, attribute, classes);
  }

  @Get(':id/features')
  features(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
    @Query('limit', new DefaultValuePipe(50), ParseIntPipe) limit: number,
    @Query('offset', new DefaultValuePipe(0), ParseIntPipe) offset: number,
    @Query('sort') sort?: string,
    @Query('dir') dir?: string,
    @Query('search') search?: string,
    @Query('filters') filters?: string,
  ) {
    if (limit < 1 || limit > MAX_PAGE || offset < 0 || offset > 5_000_000) {
      throw new BadRequestException(`limit must be from 1 to ${MAX_PAGE}`);
    }
    return this.layers.features(user, client, id, {
      limit,
      offset,
      sort: sort || undefined,
      descending: dir === 'desc',
      search: search?.trim().slice(0, 200) || undefined,
      filters: this.layers.parseFilters(filters),
    });
  }

  @Get(':id/features/:featureId')
  feature(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
    @Param('featureId', ParseIntPipe) featureId: number,
  ) {
    return this.layers.feature(user, client, id, featureId);
  }

  /** Which plots of the layer are surveyed (approved / waiting for review), for the map colours. 304 when unchanged. */
  @Get(':id/survey-status')
  async surveyStatus(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
    @Res() reply: FastifyReply,
    @Headers('if-none-match') ifNoneMatch?: string,
  ) {
    const { etag, status } = await this.layers.surveyStatus(
      user,
      client,
      id,
      ifNoneMatch,
    );
    // The browser keeps it but asks again each time, with the ETag: a few bytes while nothing changed.
    reply.header('Cache-Control', 'private, no-cache').header('ETag', etag);
    return status
      ? reply.send(status)
      : reply.status(HttpStatus.NOT_MODIFIED).send();
  }

  /**
   * A map tile with every layer asked for in it: ?l=[[layerId, ["attribute", ...]], ...]. A map asks for many tiles at
   * once, so tiles have their own, higher, rate allowance.
   */
  @Get('tiles/:z/:x/:y')
  @Throttle('tiles')
  async tile(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('z', ParseIntPipe) z: number,
    @Param('x', ParseIntPipe) x: number,
    @Param('y', ParseIntPipe) y: number,
    @Res() reply: FastifyReply,
    @Query('l') layers?: string,
    @Headers('if-none-match') ifNoneMatch?: string,
  ) {
    const size = 2 ** z;
    if (z < 0 || z > 22 || x < 0 || y < 0 || x >= size || y >= size) {
      throw new BadRequestException('No such tile');
    }
    let asked: unknown;
    try {
      asked = JSON.parse(layers ?? '');
    } catch {
      throw new BadRequestException('l is not valid JSON');
    }
    const valid =
      Array.isArray(asked) &&
      asked.length > 0 &&
      asked.length <= MAX_TILE_LAYERS &&
      asked.every(
        (entry) =>
          Array.isArray(entry) &&
          Number.isSafeInteger(entry[0]) &&
          entry[0] > 0 &&
          Array.isArray(entry[1]) &&
          entry[1].length <= MAX_TILE_PROPS &&
          entry[1].every((name: unknown) => typeof name === 'string'),
      );
    if (!valid) {
      throw new BadRequestException(
        'l must be a list of [layer id, [attribute names]]',
      );
    }
    const { etag, tile } = await this.layers.tile(
      user,
      client,
      z,
      x,
      y,
      asked as [number, string[]][],
      ifNoneMatch,
    );
    // The address carries the version of the data, so the browser or app may keep a tile; it is private to this user.
    // After the hour, asking again with the ETag costs a 304 of a few bytes instead of the tile.
    reply.header('Cache-Control', 'private, max-age=3600').header('ETag', etag);
    if (tile === undefined) {
      return reply.status(HttpStatus.NOT_MODIFIED).send();
    }
    if (!tile) {
      return reply.status(HttpStatus.NO_CONTENT).send();
    }
    return reply
      .header('Content-Encoding', 'gzip')
      .header('Content-Type', 'application/x-protobuf')
      .send(tile.body);
  }

  /** Glyphs for the labels on the map, in the address form MapLibre asks for: fonts/{fontstack}/{range}.pbf */
  @Get('fonts/:font/:range')
  @Throttle('tiles')
  async glyphs(
    @Param('font') font: string,
    @Param('range') range: string,
    @Res() reply: FastifyReply,
  ) {
    const match = /^(\d{1,5})-(\d{1,5})\.pbf$/.exec(range);
    if (!MAP_FONTS.includes(font) || !match) {
      throw new BadRequestException('No such font');
    }
    const glyphs = await this.layers.glyphs(font, `${match[1]}-${match[2]}`);
    reply.header('Cache-Control', 'private, max-age=604800, immutable');
    if (!glyphs) {
      return reply.status(HttpStatus.NO_CONTENT).send();
    }
    if (glyphs.encoding) {
      reply.header('Content-Encoding', glyphs.encoding);
    }
    return reply
      .header('Content-Type', 'application/x-protobuf')
      .send(glyphs.body);
  }

  /** Step one of an export: checks the right to export, records it, and answers with a one-time download link. */
  @Post(':id/export-link')
  exportLink(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ExportDto,
  ) {
    return this.exports.exportLink(user, client, id, dto.format, {
      search: dto.search?.trim().slice(0, 200) || undefined,
      filters: this.layers.parseFilters(
        dto.filters ? JSON.stringify(dto.filters) : undefined,
      ),
    });
  }
}
