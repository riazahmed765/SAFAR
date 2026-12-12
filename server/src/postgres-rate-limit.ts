import { AppError } from './errors.js';
import type { Database } from './db.js';
import type { RateLimiter } from './rate-limit.js';

export class PostgresRateLimiter implements RateLimiter {
  private operations = 0;
  constructor(private db: Database) {}

  async take(key: string, limit: number, seconds: number) {
    try {
      const [result] = await this.db.$queryRaw<Array<{ count: number; ttl: number }>>`
        INSERT INTO rate_limit_buckets ("key", "count", "expiresAt")
        VALUES (${key}, 1, NOW() + (${seconds} * INTERVAL '1 second'))
        ON CONFLICT ("key") DO UPDATE SET
          "count" = CASE WHEN rate_limit_buckets."expiresAt" <= NOW() THEN 1 ELSE rate_limit_buckets."count" + 1 END,
          "expiresAt" = CASE WHEN rate_limit_buckets."expiresAt" <= NOW() THEN EXCLUDED."expiresAt" ELSE rate_limit_buckets."expiresAt" END
        RETURNING "count", GREATEST(1, CEIL(EXTRACT(EPOCH FROM ("expiresAt" - NOW()))))::INTEGER AS "ttl"
      `;
      if (++this.operations % 100 === 0) {
        void this.db.$executeRaw`DELETE FROM rate_limit_buckets WHERE "expiresAt" < NOW()`.catch(() => undefined);
      }
      if (result.count > limit) throw new AppError(429, 'RATE_LIMITED', 'Too many attempts. Please wait before trying again.', result.ttl);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(503, 'RATE_LIMIT_UNAVAILABLE', 'Sign-in is temporarily unavailable. Please try again shortly.');
    }
  }
}
