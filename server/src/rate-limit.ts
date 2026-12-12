import type { Redis } from 'ioredis';
import { AppError } from './errors.js';

export interface RateLimiter { take(key: string, limit: number, seconds: number): Promise<void>; }
const fixedWindow = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return {count, redis.call('TTL', KEYS[1])}
`;
export class RedisRateLimiter implements RateLimiter {
  constructor(private redis: Redis) {}
  async take(key: string, limit: number, seconds: number) {
    let result: [number, number];
    try { result = await this.redis.eval(fixedWindow, 1, `safar:limit:${key}`, seconds) as [number, number]; }
    catch { throw new AppError(503, 'RATE_LIMIT_UNAVAILABLE', 'Sign-in is temporarily unavailable. Please try again shortly.'); }
    if (result[0] > limit) throw new AppError(429, 'RATE_LIMITED', 'Too many attempts. Please wait before trying again.', Math.max(result[1], 1));
  }
}
