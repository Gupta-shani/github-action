import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Redis } from 'ioredis';
import type { Env } from '../config/env.js';
import { REDIS } from '../redis/redis.module.js';
import { ConsoleSmsSender } from './services/console-sms-sender.js';
import { SMS_SENDER, type SmsSender } from './services/sms-sender.js';
import { TwoFactorSmsSender } from './services/two-factor-sms-sender.js';

@Global()
@Module({
  providers: [
    {
      provide: SMS_SENDER,
      inject: [ConfigService, REDIS],
      useFactory: (
        config: ConfigService<Env, true>,
        redis: Redis,
      ): SmsSender =>
        config.get('SMS_PROVIDER', { infer: true }) === 'twofactor'
          ? new TwoFactorSmsSender(
              config.get('SMS_OTP_URL', { infer: true }),
              config.get('SMS_API_KEY', { infer: true }),
              config.get('SMS_TEMPLATE_NAME', { infer: true }),
            )
          : new ConsoleSmsSender(redis),
    },
  ],
  exports: [SMS_SENDER],
})
export class SmsModule {}
