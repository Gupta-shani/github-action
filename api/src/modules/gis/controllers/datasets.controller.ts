import {
  BadRequestException,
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
  type DatasetFields,
  DatasetsService,
} from '../services/datasets.service.js';
import { DatasetDto, DatasetSearchQuery } from '../dto/dataset.dto.js';
import { ExportService } from '../services/export.service.js';
import type { GisPermission } from '../services/gis-access.service.js';
import { formFields, readUpload } from '../utils/receive-upload.js';

const NODE_PERMISSIONS: GisPermission[] = [
  'gis_file.CREATE',
  'gis_file.UPDATE',
  'gis_file.VIEW',
];

const toFields = (dto: DatasetDto): DatasetFields => ({
  name: dto.name,
  description: dto.description || null,
  nodeCd: dto.nodeCd,
  villageIds: dto.villageIds,
});

/** GIS files. Access is decided per request and per file by the database (see GisAccess), on top of the global login guard. */
@Controller('gis/datasets')
export class DatasetsController {
  constructor(
    private readonly datasets: DatasetsService,
    private readonly exports: ExportService,
  ) {}

  @Get()
  list(@Req() { user }: AuthenticatedRequest, @Client() client: ClientInfo) {
    return this.datasets.list(user, client);
  }

  /** One page of the GIS files screen, by zone and words. */
  @Get('search')
  search(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: DatasetSearchQuery,
  ) {
    return this.datasets.search(user, client, query);
  }

  /** The zones of the files on the GIS files screen. */
  @Get('zones')
  zones(@Req() { user }: AuthenticatedRequest, @Client() client: ClientInfo) {
    return this.datasets.zones(user, client);
  }

  @Get('nodes')
  nodes(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query('permission') permission = 'gis_file.CREATE',
  ) {
    if (!NODE_PERMISSIONS.includes(permission as GisPermission)) {
      throw new BadRequestException('Unknown permission');
    }
    return this.datasets.nodes(user, client, permission as GisPermission);
  }

  /** multipart/form-data: the fields name, nodeCd, villageIds ("1,2,3"), description FIRST, then one file. */
  @Post()
  async upload(
    @Req() request: AuthenticatedRequest,
    @Client() client: ClientInfo,
  ) {
    const { fields, file } = await readUpload(
      request,
      async (raw) => {
        const parsed = toFields(await formFields(DatasetDto, raw));
        await this.datasets.authorizeCreate(request.user, client, parsed);
        return parsed;
      },
      (stream, name) => this.datasets.receive(stream, name),
      true,
    );
    return this.datasets.create(request.user, client, fields, file!);
  }

  @Patch(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  update(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: DatasetDto,
  ) {
    return this.datasets.update(user, client, id, toFields(dto));
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.datasets.remove(user, client, id);
  }

  /** Step one of downloading the file as it was uploaded: the access check, the audit event, and a one-time link. */
  @Post(':id/original-link')
  original(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.exports.originalLink(user, client, id);
  }
}
