import { Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { SmsSender } from './sms-sender.js';

/** Development only (the settings refuse it in production): sends nothing, shows the OTP in the log and keeps it in Redis for tests. */
export class ConsoleSmsSender implements SmsSender {
  private readonly logger = new Logger('DevSms');

  constructor(private readonly redis: Redis) {}

  async sendOtp(mobile: string, otp: string): Promise<string> {
    await this.redis.set(`dev-sms:${mobile}`, otp, 'EX', 300);
    this.logger.warn(
      `OTP for ${mobile} is ${otp} (development sender: nothing was sent)`,
    );
    return 'console';
  }
}
