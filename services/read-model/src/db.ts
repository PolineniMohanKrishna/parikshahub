import { PrismaClient } from '../generated/client';
import { getConfig, schemaDbUrl } from '@parikshahub/shared';

let prisma: PrismaClient | null = null;

export function getReadModelDb(): PrismaClient {
  if (!prisma) {
    const cfg = getConfig();
    const url = process.env.READ_MODEL_DATABASE_URL || schemaDbUrl(cfg.databaseUrl, 'read_model');
    prisma = new PrismaClient({
      datasources: { db: { url } },
    });
  }
  return prisma;
}
