import {
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { Client, type ClientInfo } from '../../auth/decorators/client-info.js';
import type { AuthenticatedRequest } from '../../auth/guards/session-auth.guard.js';
import { formFields, readUpload } from '../../gis/utils/receive-upload.js';
import { PhotoFieldsDto } from '../dto/survey.dto.js';
import { PhotosService } from '../services/photos.service.js';

/** Survey photos: uploaded before Submit (multipart: the fields first, then the image), shown to who may see the survey. */
@Controller('survey/photos')
export class PhotosController {
  constructor(private readonly photos: PhotosService) {}

  @Post()
  async upload(
    @Req() request: AuthenticatedRequest,
    @Client() client: ClientInfo,
  ) {
    const { fields, file } = await readUpload(
      request,
      async (raw) => {
        const dto = await formFields(PhotoFieldsDto, raw);
        return {
          dto,
          place: await this.photos.authorize(request.user, client, dto),
        };
      },
      (stream, name) => this.photos.receive(stream, name),
      true,
    );
    return this.photos.store(
      request.user,
      client,
      fields.dto,
      fields.place,
      file!,
    );
  }

  @Get(':id')
  async open(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('id', ParseIntPipe) id: number,
    @Res() reply: FastifyReply,
  ) {
    const photo = await this.photos.open(user, client, id);
    // A stored photo never changes: the browser may keep it.
    return reply
      .header('Content-Type', photo.mime)
      .header('Content-Length', String(photo.size))
      .header('Cache-Control', 'private, max-age=604800, immutable')
      .header('X-Content-Type-Options', 'nosniff')
      .send(photo.stream);
  }
}
