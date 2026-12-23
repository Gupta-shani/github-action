import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Param,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { Public } from '../../auth/decorators/public.decorator.js';
import { RateLimitGuard } from '../../auth/guards/rate-limit.guard.js';
import {
  EXPORT_RETRY_SECONDS,
  ExportService,
} from '../services/export.service.js';

/**
 * Where a one-time download link leads. No access token here, because the browser opens the link itself as an ordinary
 * download: the link IS the permission. It was issued a moment ago to a caller who passed the access check, it is 256
 * random bits, it works once and for one minute. Guessing is further slowed by the per-address rate limit.
 */
@Public()
@UseGuards(RateLimitGuard)
@Controller('gis/downloads')
export class DownloadsController {
  constructor(private readonly exports: ExportService) {}

  @Get(':ticket')
  async download(@Param('ticket') ticket: string, @Res() reply: FastifyReply) {
    const file = await this.exports.redeem(ticket).catch((error: unknown) => {
      if (
        error instanceof HttpException &&
        error.getStatus() === HttpStatus.TOO_MANY_REQUESTS
      ) {
        reply.header('Retry-After', EXPORT_RETRY_SECONDS);
      }
      throw error;
    });
    if (file.size !== undefined) {
      reply.header('Content-Length', file.size);
    }
    return reply
      .header('Content-Type', file.contentType)
      .header(
        'Content-Disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
      )
      .send(file.stream);
  }
}
