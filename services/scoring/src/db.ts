import { PrismaClient } from '../generated/client';
import { getConfig, schemaDbUrl } from '@parikshahub/shared';

let prisma: PrismaClient | null = null;

export function getScoringDb(): PrismaClient {
  if (!prisma) {
    const cfg = getConfig();
    const url = process.env.SCORING_DATABASE_URL || schemaDbUrl(cfg.databaseUrl, 'scoring');
    prisma = new PrismaClient({
      datasources: { db: { url } },
    });
  }
  return prisma;
}
