import dotenv from 'dotenv';
import { defineConfig } from 'prisma/config';
dotenv.config({ path: 'server/.env', quiet: true });
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations', seed: 'tsx prisma/seed.ts' },
  datasource: { url: process.env.DATABASE_URL ?? 'postgresql://safar:configure-me@localhost:5433/safar' },
});
