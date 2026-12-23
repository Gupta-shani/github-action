import type { SmsSender } from './sms-sender.js';

const TIMEOUT_MS = 5000;

/** Sends the OTP through 2Factor.in using a DLT-registered template. The API key is part of the URL, so it is never logged or put in an error. */
export class TwoFactorSmsSender implements SmsSender {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly template: string,
  ) {}

  async sendOtp(mobile: string, otp: string): Promise<string> {
    // No retry: a repeated request could deliver the OTP twice.
    const response = await fetch(
      `${this.baseUrl}/${this.apiKey}/SMS/${mobile}/${otp}/${encodeURIComponent(this.template)}`,
      { method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS) },
    );
    const body = (await response.json().catch(() => null)) as {
      Status?: string;
      Details?: string;
    } | null;
    if (!response.ok || body?.Status !== 'Success' || !body.Details) {
      throw new Error(
        `2Factor did not accept the OTP (HTTP ${response.status}): ${body?.Details ?? 'no details'}`,
      );
    }
    return body.Details;
  }
}
