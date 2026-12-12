import { createDatabase } from '../server/src/db.js';
import { seedDevelopment } from './seed-data.js';
if (process.env.NODE_ENV === 'production' || process.env.OTP_PROVIDER !== 'mock') throw new Error('Demo seeding is allowed only in local/test environments with mock OTP.');
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
const db = createDatabase(process.env.DATABASE_URL);
try {
  await seedDevelopment(db, process.env.SEED_ADMIN_PHONE || '+923000000001');
  console.log('SAFAR development fixtures are ready. Existing accounts and financial balances were preserved.');
} finally { await db.$disconnect(); }
