// Loopback-only development harness. Production always uses server/src/server.ts + PostgreSQL + Redis.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import pino from 'pino';
import { loadConfig } from '../src/config.js';
import { createDatabase } from '../src/db.js';
import { AuthService } from '../src/auth-service.js';
import { MockOtpProvider } from '../src/otp-provider.js';
import { AppError } from '../src/errors.js';
import type { RateLimiter } from '../src/rate-limit.js';
import { createApp } from '../src/app.js';
import { createRealtime } from '../src/realtime.js';
import { seedDevelopment } from '../../prisma/seed-data.js';
import {startPushWorker} from '../src/wallet-notifications.js';

class LocalRateLimiter implements RateLimiter {
  private counters = new Map<string, { count: number; expires: number }>();
  async take(key: string, limit: number, seconds: number) {
    const now = Date.now();
    for (const [id, bucket] of this.counters) if (bucket.expires <= now) this.counters.delete(id);
    const bucket = this.counters.get(key) ?? { count: 0, expires: now + seconds * 1000 };
    this.counters.set(key, bucket); bucket.count++;
    if (bucket.count > limit) throw new AppError(429, 'RATE_LIMITED', 'Too many attempts. Please wait before trying again.', Math.ceil((bucket.expires - now) / 1000));
  }
}
async function main() {
  if (process.env.NODE_ENV !== 'development' || process.env.OTP_PROVIDER !== 'mock') throw new Error('The local harness requires development + mock OTP.');
  const dataDir = resolve('.local/api-database');
  await mkdir(dataDir, { recursive: true });
  const embedded = await PGlite.create({ dataDir });
  await embedded.exec('CREATE TABLE IF NOT EXISTS _safar_local_migrations (name text primary key, hash text not null);');
  const migrations = resolve('prisma/migrations');
  for (const entry of (await readdir(migrations, { withFileTypes: true })).filter((item) => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const sql = await readFile(resolve(migrations, entry.name, 'migration.sql'), 'utf8');
    const hash = createHash('sha256').update(sql).digest('hex');
    const applied = await embedded.query<{ hash: string }>('SELECT hash FROM _safar_local_migrations WHERE name=$1', [entry.name]);
    if (applied.rows.length) {
      if (applied.rows[0].hash !== hash) throw new Error('An applied local migration changed. Add a new migration instead.');
      continue;
    }
    await embedded.transaction(async (tx) => { await tx.exec(sql); await tx.query('INSERT INTO _safar_local_migrations(name,hash) VALUES($1,$2)', [entry.name, hash]); });
  }
  const socket = new PGLiteSocketServer({ db: embedded, host: '127.0.0.1', port: 0, maxConnections: 8 });
  await socket.start();
  const config = loadConfig({ ...process.env, HOST: '127.0.0.1', DATABASE_URL: `postgresql://postgres@${socket.getServerConn()}/postgres` });
  const db = createDatabase(config.DATABASE_URL, 1);
  await db.$connect();
  await seedDevelopment(db, process.env.SEED_ADMIN_PHONE || '+923000000001');
  const auth = new AuthService(db, config, new LocalRateLimiter(), new MockOtpProvider());
  const logger = pino({ level: 'warn', base: undefined });
  const server = createServer(createApp(auth, logger, async () => 'LOCAL_DEVELOPMENT_LIMITER'));
  const io = createRealtime(server, auth);
  const stopPush=startPushWorker(db,config);
  await new Promise<void>((done, reject) => { server.once('error', reject); server.listen(config.PORT, '127.0.0.1', done); });
  console.log(`SAFAR local API ready at http://127.0.0.1:${config.PORT}. Mock OTP only; development database and in-memory rate limiter.`);
  let stopping = false;
  async function stop() {
    if (stopping) return; stopping = true;
    stopPush();
    await new Promise<void>((done) => io.close(() => done()));
    await db.$disconnect(); await socket.stop(); await embedded.close();
  }
  process.on('SIGINT', () => void stop()); process.on('SIGTERM', () => void stop());
}
main().catch((error) => { console.error(`Local SAFAR startup failed (${error instanceof Error ? error.name : 'Error'}). Check schema, configuration and whether port 4000 is free.`); process.exit(1); });
