import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { MobileAuthController } from './controllers/mobile-auth.controller.js';
import { MobileAuthService } from './services/mobile-auth.service.js';

/** Sign-in, token refresh and sign-out of the mobile app. Every other API is the same one the web portal uses. */
@Module({
  imports: [AuthModule],
  controllers: [MobileAuthController],
  providers: [MobileAuthService],
})
export class MobileAuthModule {}
