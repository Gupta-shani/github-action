import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { Client, type ClientInfo } from '../decorators/client-info.js';
import { SwitchSessionDto } from '../dto/switch-session.dto.js';
import type { AuthenticatedRequest } from '../guards/session-auth.guard.js';
import { RateLimitGuard } from '../guards/rate-limit.guard.js';
import { AuthService } from '../services/auth.service.js';
import { SessionService } from '../services/session.service.js';
import {
  COOKIE_FLAGS,
  sessionCookieName,
  sessionToken,
} from '../utils/session-cookie.js';

@Controller('session')
export class SessionController {
  constructor(
    private readonly sessions: SessionService,
    private readonly auth: AuthService,
  ) {}

  /** Who is signed in and what they may do: what the page asks for after a reload. The global guard keeps the session alive. */
  @Get()
  async current(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
  ) {
    return { ...user, ...(await this.sessions.describe(user, client)) };
  }

  /** The roles and places the signed-in user can switch to. */
  @Get('choices')
  choices(@Req() { user }: AuthenticatedRequest) {
    return this.auth.choices(user.userId);
  }

  /** Another role and/or place without signing in again: a new session in this tab's cookie, the current one ends. */
  @Post('switch')
  @HttpCode(HttpStatus.OK)
  @UseGuards(RateLimitGuard)
  async switch(
    @Req() req: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Body() dto: SwitchSessionDto,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    // A browser session only: the mobile app's bearer token has no cookie to replace.
    const name = sessionToken(req) ? sessionCookieName(req) : null;
    if (!name) {
      throw new UnauthorizedException();
    }
    const { sessionToken: token, ...body } = await this.auth.switchSession(
      req.user,
      dto,
      client,
    );
    res.setCookie(name, token, COOKIE_FLAGS);
    return body;
  }
}
