import { getBroker, QueueNames, logInfo } from '@parikshahub/shared';
import { NotificationsService } from './services/notifications.service';
import { getNotificationsDb } from './db';

export async function startNotificationsWorker(options?: {
  smsPrefetch?: number;
  pollMs?: number;
}) {
  const service = new NotificationsService();
  const broker = getBroker();

  const smsHandle = await broker.consumeQueue<{
    dispatchId: string;
    recipientId: string;
    referenceKey: string;
    verifyDelayMs?: number;
  }>(
    QueueNames.NOTIFY_SMS,
    async (job) => {
      await service.processSmsJob(job.payload, job.traceId);
    },
    { prefetch: options?.smsPrefetch ?? 10, pollMs: options?.pollMs ?? 50 }
  );

  const verifyHandle = await broker.consumeQueue<{
    dispatchId: string;
    vendorMessageId: string;
  }>(
    QueueNames.NOTIFY_VERIFY,
    async (job) => {
      await service.processSmsVerifyJob(job.payload, job.traceId);
    },
    { prefetch: 10, pollMs: options?.pollMs ?? 60 }
  );

  const waHandle = await broker.consumeQueue<{ dispatchId: string }>(
    QueueNames.NOTIFY_WHATSAPP,
    async (job) => {
      await service.processWhatsAppJob(job.payload, job.traceId);
    },
    { prefetch: 5, pollMs: options?.pollMs ?? 60 }
  );

  const deptHandle = await broker.consumeQueue<{ deliveryId: string }>(
    QueueNames.NOTIFY_DEPT,
    async (job) => {
      await service.processDepartmentWebhookJob(job.payload, job.traceId);
    },
    { prefetch: 5, pollMs: options?.pollMs ?? 80 }
  );

  logInfo('notifications-worker', 'startup', 'Notifications worker listening on SMS, Verify, WhatsApp, Dept queues');

  return {
    stop: async () => {
      await smsHandle.stop();
      await verifyHandle.stop();
      await waHandle.stop();
      await deptHandle.stop();
    },
  };
}

if (require.main === module) {
  startNotificationsWorker()
    .then((handle) => {
      const shutdown = async () => {
        await handle.stop();
        await getNotificationsDb().$disconnect();
        process.exit(0);
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
