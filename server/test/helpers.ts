import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { Pool } from 'pg';
import { createDatabase } from '../src/db.js';
import { loadConfig } from '../src/config.js';
import { AppError } from '../src/errors.js';
import type { RateLimiter } from '../src/rate-limit.js';

export class TestRateLimiter implements RateLimiter {
  private buckets = new Map<string, { count: number; expires: number }>();
  private offset = 0;
  advance(ms: number) { this.offset += ms; }
  async take(key: string, limit: number, seconds: number) {
    const now = Date.now() + this.offset;
    let bucket = this.buckets.get(key);
    if (!bucket || bucket.expires <= now) { bucket = { count: 0, expires: now + seconds * 1000 }; this.buckets.set(key, bucket); }
    bucket.count++;
    if (bucket.count > limit) throw new AppError(429, 'RATE_LIMITED', 'Too many attempts.', Math.ceil((bucket.expires - now) / 1000));
  }
}
export function testConfig(databaseUrl: string) {
  return loadConfig({ NODE_ENV: 'test', DATABASE_URL: databaseUrl, REDIS_URL: 'redis://127.0.0.1:6380',
    JWT_SECRET: 'j'.repeat(64), OTP_HASH_SECRET: 'o'.repeat(64), DATA_ENCRYPTION_KEY: 'a'.repeat(64),
    OTP_PROVIDER: 'mock', CORS_ORIGINS: 'http://localhost:3000,http://localhost:8081', LOG_LEVEL: 'silent' });
}
export async function createTestDatabase() {
  const external = process.env.TEST_DATABASE_URL;
  let embedded: PGlite | undefined;
  let socket: PGLiteSocketServer | undefined;
  let pool: Pool | undefined;
  let url: string;
  if (external) {
    const parsed = new URL(external);
    if (!['localhost', '127.0.0.1'].includes(parsed.hostname) || !parsed.pathname.endsWith('_test')) throw new Error('Integration tests require a LOCAL dedicated database ending in _test.');
    url = external;
    pool = new Pool({ connectionString: url });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  } else {
    embedded = await PGlite.create();
    // Prisma's pool remains size 1. Allow replacement sockets while an errored
    // connection is still closing, otherwise expected DB rejections race cleanup.
    socket = new PGLiteSocketServer({ db: embedded, host: '127.0.0.1', port: 0, maxConnections: 8 });
    await socket.start();
    url = `postgresql://postgres@${socket.getServerConn()}/postgres`;
  }
  const root = resolve('prisma/migrations');
  for (const directory of (await readdir(root, { withFileTypes: true })).filter((entry) => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const sql = await readFile(resolve(root, directory.name, 'migration.sql'), 'utf8');
    if (pool) await pool.query(sql); else await embedded!.exec(sql);
  }
  const db = createDatabase(url, external ? 5 : 1);
  await db.$connect();
  return { db, url, async close() { await db.$disconnect(); await pool?.end(); await socket?.stop(); await embedded?.close(); } };
}
