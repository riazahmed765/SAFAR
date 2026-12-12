export class AppError extends Error {
  constructor(public status: number, public code: string, message: string, public retryAfter?: number) { super(message); }
}
export const invalidOtp = () => new AppError(400, 'OTP_INVALID', 'The verification code is invalid or expired. Request a new code.');
export const unauthorized = () => new AppError(401, 'UNAUTHENTICATED', 'Please sign in again.');
