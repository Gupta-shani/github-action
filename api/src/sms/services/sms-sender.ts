export const SMS_SENDER = Symbol('SMS_SENDER');

export interface SmsSender {
  /** Sends the OTP to a 10-digit Indian mobile number and returns the provider's reference for the message. */
  sendOtp(mobile: string, otp: string): Promise<string>;
}
