import { Pool } from 'pg';
import { getConfig } from './env';

let sharedPool: Pool | null = null;

export function getInfraPool(): Pool {
  if (!sharedPool) {
    const { databaseUrl } = getConfig();
    sharedPool = new Pool({
      connectionString: databaseUrl,
      max: 15,
    });
  }
  return sharedPool;
}

export async function closeInfraPool(): Promise<void> {
  if (sharedPool) {
    await sharedPool.end();
    sharedPool = null;
  }
}
