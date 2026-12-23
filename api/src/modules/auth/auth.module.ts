import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import type { Env } from '../../config/env.js';
import { AccessService } from './services/access.service.js';
import { AdminTransaction } from './services/admin-transaction.service.js';
import { AuthAudit } from './services/auth-audit.service.js';
import { RequestAudit } from './services/request-audit.service.js';
import { AuthController } from './controllers/auth.controller.js';
import { AuthService } from './services/auth.service.js';
import { ApiThrottleGuard } from './guards/api-throttle.guard.js';
import { SessionAuthGuard } from './guards/session-auth.guard.js';
import { JWT_AUDIENCE, JWT_ISSUER, deriveKey } from './utils/keys.js';
import { OtpService } from './services/otp.service.js';
import { RateLimitGuard } from './guards/rate-limit.guard.js';
import { SessionController } from './controllers/session.controller.js';
import { SessionService } from './services/session.service.js';

@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        // The token key is derived for this one purpose. The algorithm, issuer and audience are pinned on both sides,
        // so a token in another algorithm or made for another service is refused.
        secret: deriveKey(
          config.get('JWT_ACCESS_SECRET', { infer: true }),
          'jwt',
        ),
        signOptions: {
          algorithm: 'HS256',
          issuer: JWT_ISSUER,
          audience: JWT_AUDIENCE,
          expiresIn: config.get('JWT_ACCESS_TTL_SECONDS', { infer: true }),
        },
        verifyOptions: {
          algorithms: ['HS256'],
          issuer: JWT_ISSUER,
          audience: JWT_AUDIENCE,
        },
      }),
    }),
  ],
  controllers: [AuthController, SessionController],
  providers: [
    AccessService,
    AdminTransaction,
    AuthService,
    SessionService,
    OtpService,
    AuthAudit,
    RequestAudit,
    RateLimitGuard,
    // Order matters: first who the caller is, then how often they may call.
    { provide: APP_GUARD, useClass: SessionAuthGuard },
    { provide: APP_GUARD, useClass: ApiThrottleGuard },
  ],
  exports: [
    AdminTransaction,
    AccessService,
    AuthAudit,
    AuthService,
    SessionService,
    RateLimitGuard,
  ],
})
export class AuthModule {}
