import type { IncomingMessage, ServerResponse } from 'node:http';
import pino from 'pino';
import { AuthService } from '../server/src/auth-service.js';
import { loadConfig } from '../server/src/config.js';
import { createDatabase } from '../server/src/db.js';
import { MockOtpProvider, TwilioOtpProvider } from '../server/src/otp-provider.js';
import { PostgresRateLimiter } from '../server/src/postgres-rate-limit.js';
import { createApp } from '../server/src/app.js';

let initialization: Promise<ReturnType<typeof createApp>> | undefined;

function getApp() {
  initialization ??= (async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'production' });
    const logger = pino({ level: config.LOG_LEVEL, base: undefined, redact: ['phone', 'code', 'token', 'refreshToken', 'accessToken', 'password', 'authorization', 'cookie'] });
    const db = createDatabase(config.DATABASE_URL, 3);
    await db.$connect();
    const limiter = new PostgresRateLimiter(db);
    const auth = new AuthService(db, config, limiter, config.OTP_PROVIDER === 'mock' ? new MockOtpProvider() : new TwilioOtpProvider(config));
    return createApp(auth, logger, () => db.$queryRaw`SELECT 1`);
  })();
  return initialization;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  try {
    const app = await getApp();
    req.url = (req.url || '/').replace(/^\/api(?=\/|$)/, '') || '/';
    return (app as unknown as (request: IncomingMessage, response: ServerResponse) => void)(req, res);
  } catch {
    console.error('SAFAR API initialization failed. Check the Vercel environment and database migrations.');
    if (!res.headersSent) {
      res.statusCode = 503;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE', message: 'SAFAR is temporarily unavailable.' } }));
    }
  }
}
