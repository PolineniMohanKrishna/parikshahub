import { getConfig, logInfo } from '@parikshahub/shared';
import { startNotificationsService } from './app';
import { getNotificationsDb } from './db';

async function bootstrap() {
  const cfg = getConfig();
  const { stop } = await startNotificationsService(cfg.ports.notifications);
  logInfo('notifications-service', 'startup', 'Notifications service booted');

  const shutdown = async () => {
    await stop();
    await getNotificationsDb().$disconnect();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error(err);
  process.exit(1);
});
