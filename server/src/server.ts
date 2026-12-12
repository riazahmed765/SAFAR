import { createServer } from 'node:http';
import {startPushWorker} from './wallet-notifications.js';
import { Redis } from 'ioredis';
import pino from 'pino';
import { loadConfig } from './config.js';
import { createDatabase } from './db.js';
import { AuthService } from './auth-service.js';
import { MockOtpProvider, TwilioOtpProvider } from './otp-provider.js';
import { RedisRateLimiter } from './rate-limit.js';
import { createApp } from './app.js';
import { createRealtime } from './realtime.js';

async function main() {
  const config = loadConfig();
  if (!config.REDIS_URL) throw new Error('REDIS_URL is required for the standalone server.');
  const logger = pino({ level: config.LOG_LEVEL, base: undefined, redact: ['phone', 'code', 'token', 'refreshToken', 'accessToken', 'password', 'authorization', 'cookie'] });
  const db = createDatabase(config.DATABASE_URL);
  const redis = new Redis(config.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false, connectTimeout: 10000 });
  redis.on('error', () => logger.warn('Redis connection unavailable'));
  await Promise.all([db.$connect(), redis.connect()]);
  const auth = new AuthService(db, config, new RedisRateLimiter(redis), config.OTP_PROVIDER === 'mock' ? new MockOtpProvider() : new TwilioOtpProvider(config));
  const app = createApp(auth, logger, () => redis.ping());
  const stopPush=startPushWorker(db,config);
  const server = createServer(app);
  const sub = redis.duplicate();
  sub.on('error', () => logger.warn('Realtime subscription unavailable'));
  await sub.connect();
  const io = createRealtime(server, auth, { pub: redis, sub });
  server.listen(config.PORT, config.HOST, () => logger.info({ port: config.PORT, otpProvider: config.OTP_PROVIDER }, 'SAFAR API ready'));
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    stopPush();
    const force = setTimeout(() => process.exit(1), 10000); force.unref();
    await new Promise<void>((done) => io.close(() => done()));
    await Promise.allSettled([db.$disconnect(), redis.quit(), sub.quit()]);
    clearTimeout(force);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}
main().catch(() => {
  // Do not print raw provider/connection errors: they can contain credentials or phone numbers.
  console.error('SAFAR API could not start. Check environment validation, database migrations, PostgreSQL and Redis availability.');
  process.exit(1);
});
