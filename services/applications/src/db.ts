import { PrismaClient } from '../../../generated/applications-client';
import { getConfig, schemaDbUrl } from '@parikshahub/shared';

let prisma: PrismaClient | null = null;

export function getApplicationsDb(): PrismaClient {
  if (!prisma) {
    const cfg = getConfig();
    const url = process.env.APPLICATIONS_DATABASE_URL || schemaDbUrl(cfg.databaseUrl, 'applications');
    prisma = new PrismaClient({
      datasources: { db: { url } },
    });
  }
  return prisma;
}
