import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { AuthService, type LoginResult } from '../services/auth.service.js';
import { Client, type ClientInfo } from '../decorators/client-info.js';
import { ChangePasswordDto } from '../dto/change-password.dto.js';
import { ForgotPasswordDto } from '../dto/forgot-password.dto.js';
import { ForgotPasswordOtpDto } from '../dto/forgot-password-otp.dto.js';
import { LoginDto } from '../dto/login.dto.js';
import { LoginOtpDto } from '../dto/login-otp.dto.js';
import { PasswordOtpRequestDto } from '../dto/password-otp-request.dto.js';
import { SelectAssignmentDto } from '../dto/select-assignment.dto.js';
import { Public } from '../decorators/public.decorator.js';
import { RateLimitGuard } from '../guards/rate-limit.guard.js';
import { SessionService } from '../services/session.service.js';
import {
  COOKIE_FLAGS,
  otherSessionCookies,
  sessionCookieName,
  sessionToken,
} from '../utils/session-cookie.js';

@Public()
@UseGuards(RateLimitGuard)
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
  ) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() dto: LoginDto,
    @Client() client: ClientInfo,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    const cookie = this.cookieName(req);
    return this.respond(
      req,
      res,
      cookie,
      client,
      await this.auth.login(dto, client),
    );
  }

  /** Sign-in, step two: the OTP sent after a right username and password. */
  @Post('login/otp')
  @HttpCode(HttpStatus.OK)
  async loginOtp(
    @Body() dto: LoginOtpDto,
    @Client() client: ClientInfo,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    const cookie = this.cookieName(req);
    return this.respond(
      req,
      res,
      cookie,
      client,
      await this.auth.loginOtp(dto, client),
    );
  }

  @Post('select')
  @HttpCode(HttpStatus.OK)
  async select(
    @Body() dto: SelectAssignmentDto,
    @Client() client: ClientInfo,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    const cookie = this.cookieName(req);
    return this.respond(
      req,
      res,
      cookie,
      client,
      await this.auth.select(dto, client),
    );
  }

  @Post('change-password/otp')
  @HttpCode(HttpStatus.OK)
  requestPasswordOtp(
    @Body() dto: PasswordOtpRequestDto,
    @Client() client: ClientInfo,
  ) {
    return this.auth.requestPasswordOtp(dto, client);
  }

  @Post('change-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  changePassword(@Body() dto: ChangePasswordDto, @Client() client: ClientInfo) {
    return this.auth.changePassword(dto, client);
  }

  @Post('forgot-password/otp')
  @HttpCode(HttpStatus.OK)
  requestResetOtp(
    @Body() dto: ForgotPasswordOtpDto,
    @Client() client: ClientInfo,
  ) {
    return this.auth.requestResetOtp(dto, client);
  }

  @Post('forgot-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  resetPassword(@Body() dto: ForgotPasswordDto, @Client() client: ClientInfo) {
    return this.auth.resetPassword(dto, client);
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Req() req: FastifyRequest,
    @Client() client: ClientInfo,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    const token = sessionToken(req);
    if (!token) {
      throw new UnauthorizedException();
    }
    await this.sessions.logout(token, client);
    res.clearCookie(this.cookieName(req), COOKIE_FLAGS);
  }

  private cookieName(req: FastifyRequest): string {
    const name = sessionCookieName(req);
    if (!name) {
      throw new BadRequestException('Malformed tab id');
    }
    return name;
  }

  /**
   * The session token travels only in an httpOnly cookie that JavaScript on the page cannot read, named after the tab
   * that signed in. The session the tab's cookie held before ends. Cookies of other tabs whose sessions have ended are
   * removed, so they do not pile up.
   */
  private async respond(
    req: FastifyRequest,
    res: FastifyReply,
    name: string,
    client: ClientInfo,
    result: LoginResult,
  ) {
    // A login step that is not finished has no session to set.
    if (!('sessionToken' in result)) {
      return result;
    }
    const { sessionToken: token, ...body } = result;
    res.setCookie(name, token, COOKIE_FLAGS);
    const previous = sessionToken(req);
    if (previous) await this.sessions.endReplaced(previous, client);
    const others = otherSessionCookies(req, name);
    const ended = await this.sessions.ended(others.map(([, value]) => value));
    for (const [other, value] of others) {
      if (ended.has(value)) res.clearCookie(other, COOKIE_FLAGS);
    }
    return body;
  }
}
