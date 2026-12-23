import {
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
import { Client, type ClientInfo } from '../../auth/decorators/client-info.js';
import { ListQuery } from '../../users/list-page.js';
import type { AuthenticatedRequest } from '../../auth/guards/session-auth.guard.js';
import { VillageDto } from '../dto/village.dto.js';
import type { GisAdminPermission } from '../services/gis-access.service.js';
import {
  type VillageFields,
  VillagesService,
} from '../services/villages.service.js';
import { formFields, readUpload } from '../utils/receive-upload.js';

/** Villages and their files. */
@Controller('gis/villages')
export class VillagesController {
  constructor(private readonly villages: VillagesService) {}

  @Get()
  list(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: ListQuery,
  ) {
    return this.villages.list(user, client, query);
  }

  /** Id and name of every village: the choices of the "Villages" field of a GIS file. */
  @Get('choices')
  choices(@Req() { user }: AuthenticatedRequest, @Client() client: ClientInfo) {
    return this.villages.choices(user, client);
  }

  /** The tehsils a village can be in (Master data > Code values, field GIS002). */
  @Get('tehsils')
  tehsils(@Req() { user }: AuthenticatedRequest, @Client() client: ClientInfo) {
    return this.villages.tehsils(user, client);
  }

  /** multipart/form-data: the fields tehsilCode, name and description FIRST, then the village's file (kept whole). */
  @Post()
  async create(
    @Req() request: AuthenticatedRequest,
    @Client() client: ClientInfo,
  ) {
    const { fields, file } = await this.read(
      request,
      client,
      'gis_village.CREATE',
      true,
    );
    return this.villages.create(request.user, client, fields, file!);
  }

  /** As create; the file is optional (without one, the village keeps its file). */
  @Put(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async update(
    @Req() request: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
  ) {
    const { fields, file } = await this.read(
      request,
      client,
      'gis_village.UPDATE',
      false,
    );
    return this.villages.update(request.user, client, id, fields, file);
  }

  /** A village made before whole files were kept gets its file back from a GIS file with the same bytes. */
  @Post(':id/restore-file')
  restoreFile(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.villages.restore(user, client, id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.villages.remove(user, client, id);
  }

  private read(
    request: AuthenticatedRequest,
    client: ClientInfo,
    permission: GisAdminPermission,
    fileRequired: boolean,
  ) {
    return readUpload(
      request,
      async (raw): Promise<VillageFields> => {
        const dto = await formFields(VillageDto, raw);
        await this.villages.authorize(request.user, client, permission);
        return {
          tehsilCode: dto.tehsilCode,
          name: dto.name,
          description: dto.description || null,
        };
      },
      (stream, name) => this.villages.receive(stream, name),
      fileRequired,
    );
  }
}
