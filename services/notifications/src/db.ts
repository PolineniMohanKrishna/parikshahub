import { PrismaClient } from '../generated/client';
import { getConfig, schemaDbUrl } from '@parikshahub/shared';

let prisma: PrismaClient | null = null;

export function getNotificationsDb(): PrismaClient {
  if (!prisma) {
    const cfg = getConfig();
    const url = process.env.NOTIFICATIONS_DATABASE_URL || schemaDbUrl(cfg.databaseUrl, 'notifications');
    prisma = new PrismaClient({
      datasources: { db: { url } },
    });
  }
  return prisma;
}
