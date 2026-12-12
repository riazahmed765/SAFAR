import type { Config } from './config.js';
import { AppError } from './errors.js';
export interface OtpProvider { send(phone: string, code: string): Promise<void>; }
export class MockOtpProvider implements OtpProvider {
  async send(_phone: string, _code: string) { /* Deliberately no SMS and no OTP/phone logs. */ }
}
export class TwilioOtpProvider implements OtpProvider {
  constructor(private config: Config) {}
  async send(phone: string, code: string) {
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${this.config.TWILIO_ACCOUNT_SID}/Messages.json`, {
      method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Basic ${Buffer.from(`${this.config.TWILIO_ACCOUNT_SID}:${this.config.TWILIO_AUTH_TOKEN}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To: phone, From: this.config.TWILIO_FROM!, Body: `Your SAFAR verification code is ${code}. Do not share it. Expires in ${Math.floor(this.config.OTP_TTL_SECONDS / 60)} minutes.` }),
    });
    if (!response.ok) throw new AppError(503, 'SMS_UNAVAILABLE', 'The verification message could not be sent. Please try again later.');
  }
}
