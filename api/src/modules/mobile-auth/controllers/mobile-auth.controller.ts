import {
  Body,
  Controller,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Client, type ClientInfo } from '../../auth/decorators/client-info.js';
import { Public } from '../../auth/decorators/public.decorator.js';
import type { AuthenticatedRequest } from '../../auth/guards/session-auth.guard.js';
import { RateLimitGuard } from '../../auth/guards/rate-limit.guard.js';
import {
  MobileLoginDto,
  MobileLoginOtpDto,
  MobileRefreshDto,
  MobileSelectDto,
} from '../dto/mobile-auth.dto.js';
import { MobileAuthService } from '../services/mobile-auth.service.js';

/**
 * Sign-in for the mobile app (/api/v1/mobile/auth). Tokens travel in the body, never in cookies: the app keeps them in the
 * Android Keystore / iOS Keychain and sends the access token as `Authorization: Bearer <token>` to every other API.
 * Answers that carry tokens are never cached. Every route is rate-limited per address.
 */
@UseGuards(RateLimitGuard)
@Controller('mobile/auth')
export class MobileAuthController {
  constructor(private readonly mobile: MobileAuthService) {}

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  login(@Body() dto: MobileLoginDto, @Client() client: ClientInfo) {
    return this.mobile.login(dto, client);
  }

  /** Sign-in, step two: the OTP sent to the registered mobile after a right username and password. */
  @Public()
  @Post('login/otp')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  loginOtp(@Body() dto: MobileLoginOtpDto, @Client() client: ClientInfo) {
    return this.mobile.loginOtp(dto, client);
  }

  /** Second step when the person has several roles: the selection token of the login, used once, within 2 minutes. */
  @Public()
  @Post('select')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  select(@Body() dto: MobileSelectDto, @Client() client: ClientInfo) {
    return this.mobile.select(dto, client);
  }

  /** A new token pair. The refresh token sent is used up; sending it again ends the session. */
  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  refresh(@Body() dto: MobileRefreshDto, @Client() client: ClientInfo) {
    return this.mobile.refresh(dto, client);
  }

  /** Needs the access token: the session it belongs to ends. */
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  logout(@Req() { user }: AuthenticatedRequest, @Client() client: ClientInfo) {
    return this.mobile.logout(user, client);
  }
}
