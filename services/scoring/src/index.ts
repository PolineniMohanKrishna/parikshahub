import { startOutboxRelay, getConfig, logInfo } from '@parikshahub/shared';
import { startScoringService } from './app';
import { getScoringDb } from './db';

async function bootstrap() {
  const cfg = getConfig();
  const { stop } = await startScoringService(cfg.ports.scoring);
  const outbox = startOutboxRelay('scoring-service', getScoringDb(), 150);
  logInfo('scoring-service', 'startup', 'Outbox relay started');

  const shutdown = async () => {
    outbox.stop();
    await stop();
    await getScoringDb().$disconnect();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error(err);
  process.exit(1);
});
