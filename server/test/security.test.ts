import { describe, expect, it } from 'vitest';
import { testConfig } from './helpers.js';
import { loadConfig } from '../src/config.js';
import { signAccess, verifyAccess, hashToken, otpDigest, equalHash } from '../src/security.js';
import { RedisRateLimiter } from '../src/rate-limit.js';
import type { Redis } from 'ioredis';
const config = testConfig('postgresql://test:test@localhost:5432/safar_test');
describe('authentication security', () => {
  it('validates issuer, audience, signature and session identity', async () => {
    const token = await signAccess(config, 'user-id', 'session-id');
    expect(await verifyAccess(config, token)).toMatchObject({ userId: 'user-id', sessionId: 'session-id' });
    await expect(verifyAccess({ ...config, JWT_AUDIENCE: 'another-app' }, token)).rejects.toMatchObject({ status: 401 });
    await expect(verifyAccess({ ...config, JWT_SECRET: 'x'.repeat(64) }, token)).rejects.toMatchObject({ status: 401 });
  });
  it('binds OTP digests to their challenge and phone, with distinct refresh hashes', () => {
    const digest = otpDigest(config, 'challenge', '+923001234567', '123456');
    expect(digest).not.toContain('123456');
    expect(equalHash(digest, otpDigest(config, 'other', '+923001234567', '123456'))).toBe(false);
    expect(equalHash(digest, digest)).toBe(true);
    expect(hashToken('a')).not.toEqual(hashToken('b'));
  });
  it('refuses mock OTP and insecure browser origins in production', () => {
    const productionEnv = {
      NODE_ENV: 'production', DATABASE_URL: config.DATABASE_URL, REDIS_URL: config.REDIS_URL,
      JWT_SECRET: config.JWT_SECRET, OTP_HASH_SECRET: config.OTP_HASH_SECRET,
      DATA_ENCRYPTION_KEY: config.DATA_ENCRYPTION_KEY, OTP_PROVIDER: 'mock',
      CORS_ORIGINS: 'https://admin.safar.example',
    };
    expect(() => loadConfig(productionEnv)).toThrow('Mock OTP');
    expect(() => loadConfig({ ...productionEnv, NODE_ENV: 'test', CORS_ORIGINS: '*' })).toThrow('CORS_ORIGINS');
  });
  it('fails closed when Redis rate limiting is unavailable', async () => {
    const redis = { eval: async () => { throw new Error('offline'); } } as unknown as Redis;
    await expect(new RedisRateLimiter(redis).take('hashed-ip', 10, 60)).rejects.toMatchObject({ status: 503, code: 'RATE_LIMIT_UNAVAILABLE' });
  });
});
