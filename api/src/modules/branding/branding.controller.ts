import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseEnumPipe,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { Client, type ClientInfo } from '../auth/decorators/client-info.js';
import { Public } from '../auth/decorators/public.decorator.js';
import type { AuthenticatedRequest } from '../auth/guards/session-auth.guard.js';
import { readUpload } from '../gis/utils/receive-upload.js';
import { BrandingNamesDto } from './branding.dto.js';
import { BrandingService, type Picture } from './branding.service.js';

/** Only these two: the word also names the picture's columns. */
const PICTURE = new ParseEnumPipe({
  logo: 'logo',
  background: 'background',
} as const);

/**
 * Master data -> Portal branding. Reading is public (the sign-in page shows the logo, name and background before anyone
 * signs in); changing needs portal_branding.UPDATE, at the top of the hierarchy.
 */
@Controller('branding')
export class BrandingController {
  constructor(private readonly branding: BrandingService) {}

  @Public()
  @Get()
  get() {
    return this.branding.get();
  }

  /** The page asks with ?v=<when it changed>: a stored copy is never stale, so it may be kept long. Without it, always re-checked. */
  @Public()
  @Get(':picture')
  async picture(
    @Param('picture', PICTURE) picture: Picture,
    @Query('v') version: string | undefined,
    @Res() reply: FastifyReply,
  ) {
    const file = await this.branding.open(picture);
    return reply
      .header('Content-Type', file.mime)
      .header('Content-Length', String(file.size))
      .header(
        'Cache-Control',
        version ? 'public, max-age=31536000, immutable' : 'no-cache',
      )
      .header('X-Content-Type-Options', 'nosniff')
      .send(file.stream);
  }

  @Put()
  saveNames(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() dto: BrandingNamesDto,
  ) {
    return this.branding.saveNames(user, client, dto);
  }

  /** multipart/form-data with one file. The permission is checked before the file is read. */
  @Put(':picture')
  async setPicture(
    @Req() request: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('picture', PICTURE) picture: Picture,
  ) {
    const { file } = await readUpload(
      request,
      () => this.branding.authorize(request.user, client),
      (stream, name) => this.branding.receive(picture, stream, name),
      true,
    );
    return this.branding.setPicture(request.user, client, picture, file!);
  }

  @Delete(':picture')
  removePicture(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('picture', PICTURE) picture: Picture,
  ) {
    return this.branding.removePicture(user, client, picture);
  }
}
