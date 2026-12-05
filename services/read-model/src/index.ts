import { getConfig, getCacheClient, logInfo } from '@parikshahub/shared';
import { startReadModelService } from './app';
import { getReadModelDb } from './db';

async function bootstrap() {
  const cfg = getConfig();
  const { stop } = await startReadModelService(cfg.ports.readModel);
  logInfo('read-model-service', 'startup', 'Read model projector & cache ready');

  const shutdown = async () => {
    await stop();
    await getCacheClient().close();
    await getReadModelDb().$disconnect();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error(err);
  process.exit(1);
});
