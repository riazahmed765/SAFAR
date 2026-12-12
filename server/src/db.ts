import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';
export function createDatabase(url: string, max = 10) {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url, max, connectionTimeoutMillis: 10000 }), log: [] });
}
export type Database = ReturnType<typeof createDatabase>;
