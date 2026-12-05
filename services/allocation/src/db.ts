import { PrismaClient } from '../generated/client';
import { getConfig, schemaDbUrl } from '@parikshahub/shared';

let prisma: PrismaClient | null = null;

export function getAllocationDb(): PrismaClient {
  if (!prisma) {
    const cfg = getConfig();
    const url = process.env.ALLOCATION_DATABASE_URL || schemaDbUrl(cfg.databaseUrl, 'allocation');
    prisma = new PrismaClient({
      datasources: { db: { url } },
    });
  }
  return prisma;
}
