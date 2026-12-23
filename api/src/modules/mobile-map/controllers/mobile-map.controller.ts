import {
  Controller,
  Get,
  Headers,
  Param,
  ParseIntPipe,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { Client, type ClientInfo } from '../../auth/decorators/client-info.js';
import type { AuthenticatedRequest } from '../../auth/guards/session-auth.guard.js';
import { sendCached } from '../../gis/utils/send-cached.js';
import { MobileMapService } from '../services/mobile-map.service.js';

/**
 * The map of the mobile app (/api/v1/mobile/map). The tiles, fonts and feature details are the shared GIS APIs. Answers
 * carry an ETag (sendCached): a 304 of a few bytes while nothing changed matters on a surveyor's mobile data.
 */
@Controller('mobile/map')
export class MobileMapController {
  constructor(private readonly map: MobileMapService) {}

  /** The zones the caller may see, each with its schemes. */
  @Get('places')
  async places(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Res() reply: FastifyReply,
    @Headers('if-none-match') ifNoneMatch?: string,
  ) {
    return sendCached(reply, await this.map.places(user, client), ifNoneMatch);
  }

  /** What the map needs to draw one scheme's GIS files. */
  @Get('schemes/:schemeCd')
  async scheme(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('schemeCd', ParseIntPipe) schemeCd: number,
    @Res() reply: FastifyReply,
    @Headers('if-none-match') ifNoneMatch?: string,
  ) {
    return sendCached(
      reply,
      await this.map.scheme(user, client, schemeCd),
      ifNoneMatch,
    );
  }
}
