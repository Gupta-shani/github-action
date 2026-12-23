import { Injectable } from '@nestjs/common';
import type { ClientInfo } from '../../auth/decorators/client-info.js';
import {
  AuthService,
  type LoginResult,
} from '../../auth/services/auth.service.js';
import {
  type MobileTokens,
  SessionService,
} from '../../auth/services/session.service.js';
import type {
  MobileLoginDto,
  MobileLoginOtpDto,
  MobileRefreshDto,
  MobileSelectDto,
} from '../dto/mobile-auth.dto.js';

/** What the app is answered when it signs in: the tokens, who signed in, under which role and place, and what it may do. */
export type MobileLoginResult =
  | Exclude<LoginResult, { status: 'OK' }>
  | ({ status: 'OK'; tokenType: 'Bearer' } & MobileTokens &
      Pick<
        Extract<LoginResult, { status: 'OK' }>,
        'user' | 'assignment' | 'permissions'
      >);

/**
 * Sign-in for the mobile app. The checks are the web's own (password, lockout, active user, a role in force and a place
 * in Access management, one-time role selection, audit): only the way the session is carried differs.
 */
@Injectable()
export class MobileAuthService {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
  ) {}

  async login(
    dto: MobileLoginDto,
    client: ClientInfo,
  ): Promise<MobileLoginResult> {
    return this.answer(await this.auth.login(dto, client));
  }

  async loginOtp(
    dto: MobileLoginOtpDto,
    client: ClientInfo,
  ): Promise<MobileLoginResult> {
    return this.answer(await this.auth.loginOtp(dto, client, 'MOBILE'));
  }

  async select(
    dto: MobileSelectDto,
    client: ClientInfo,
  ): Promise<MobileLoginResult> {
    return this.answer(await this.auth.select(dto, client, 'MOBILE'));
  }

  refresh(dto: MobileRefreshDto, client: ClientInfo): Promise<MobileTokens> {
    return this.sessions.refreshMobile(dto.refreshToken, dto.deviceId, client);
  }

  logout(
    session: { userId: number; sessionId: string },
    client: ClientInfo,
  ): Promise<void> {
    return this.sessions.logoutMobile(session, client);
  }

  /** The refresh token is the session token of a mobile session; the CSRF token is for browsers only. */
  private answer(result: LoginResult): MobileLoginResult {
    if (result.status !== 'OK') return result;
    const {
      sessionToken,
      accessToken,
      accessExpiresIn,
      user,
      assignment,
      permissions,
    } = result;
    return {
      status: 'OK',
      tokenType: 'Bearer',
      accessToken: accessToken!,
      accessExpiresIn: accessExpiresIn!,
      refreshToken: sessionToken,
      refreshExpiresIn: this.sessions.mobileIdleSeconds,
      user,
      assignment,
      permissions,
    };
  }
}
