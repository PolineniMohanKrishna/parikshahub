import { startOutboxRelay, logInfo } from '@parikshahub/shared';
import { startAllocationService } from './app';
import { getAllocationDb } from './db';

async function main() {
  const { stop } = await startAllocationService();
  const relay = startOutboxRelay('allocation-service', getAllocationDb());
  logInfo('allocation-service', 'startup', 'Outbox relay started');

  const shutdown = async () => {
    relay.stop();
    await stop();
    await getAllocationDb().$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
