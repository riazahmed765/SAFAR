import { describe, expect, it } from 'vitest';
import { normalizePakistanPhone, requestOtpSchema, verifyOtpSchema, paginationSchema, resolveApiUrl } from '../src/index';
describe('Pakistan phone authentication inputs', () => {
  it('normalizes local and international Pakistani mobile numbers', () => {
    for (const input of ['03001234567', '3001234567', '+92 (300) 1234567', '00923001234567']) expect(normalizePakistanPhone(input)).toBe('+923001234567');
  });
  it('rejects other countries, incomplete numbers, extensions and payload injection', () => {
    for (const input of ['+12025550101', '0300123456', '03001234567 ext 1', 'abc03001234567', '+9203001234567']) expect(normalizePakistanPhone(input)).toBeNull();
  });
  it('does not accept extra role/privilege fields on verification', () => {
    expect(verifyOtpSchema.safeParse({ challengeId: '00000000-0000-4000-8000-000000000001', code: '123456', role: 'ADMIN' }).success).toBe(false);
    expect(requestOtpSchema.safeParse({ phone: '03001234567', role: 'OWNER' }).success).toBe(false);
    expect(paginationSchema.safeParse({ limit: 10001 }).success).toBe(false);
  });
  it('keeps loopback web API cookies on the same hostname', () => {
    expect(resolveApiUrl('http://localhost:4000', '127.0.0.1')).toBe('http://127.0.0.1:4000');
    expect(resolveApiUrl('https://api.safar.example', '127.0.0.1')).toBe('https://api.safar.example');
  });
});
