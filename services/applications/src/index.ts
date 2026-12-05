import { startOutboxRelay, logInfo } from '@parikshahub/shared';
import { startApplicationsService } from './app';
import { getApplicationsDb } from './db';

async function main() {
  const { stop } = await startApplicationsService();
  const relay = startOutboxRelay('applications-service', getApplicationsDb());
  logInfo('applications-service', 'startup', 'Outbox relay started');

  const shutdown = async () => {
    relay.stop();
    await stop();
    await getApplicationsDb().$disconnect();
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
