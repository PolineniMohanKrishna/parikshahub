import { getBroker, QueueNames, logInfo } from '@parikshahub/shared';
import { AdmitCardService } from './services/admit-card.service';
import { getApplicationsDb } from './db';

export interface AdmitCardJobPayload {
  admitCardId: string;
  applicationId: string;
  userId: string;
  version: number;
}

export async function startAdmitCardWorker(options?: {
  priorityPrefetch?: number;
  bulkPrefetch?: number;
  bulkDelayMs?: number;
}) {
  const admitCardService = new AdmitCardService();
  const broker = getBroker();

  // Priority lane handles reissued cards (photo update / centre cancellation) immediately
  const priorityHandle = await broker.consumeQueue<AdmitCardJobPayload>(
    QueueNames.ADMIT_CARD_PRIORITY,
    async (job) => {
      await admitCardService.generateAdmitCardPdf(job.payload.admitCardId, job.traceId);
    },
    { prefetch: options?.priorityPrefetch ?? 5, pollMs: 40 }
  );

  // Bulk lane yields briefly when priority work is waiting so urgent cards jump ahead
  const bulkHandle = await broker.consumeQueue<AdmitCardJobPayload>(
    QueueNames.ADMIT_CARD_BULK,
    async (job) => {
      const stats = await broker.getStats();
      const prio = stats.find((s) => s.queue === QueueNames.ADMIT_CARD_PRIORITY);
      if (prio && prio.pending > 0) {
        await new Promise((r) => setTimeout(r, 80));
      }
      if (options?.bulkDelayMs) {
        await new Promise((r) => setTimeout(r, options.bulkDelayMs));
      }
      await admitCardService.generateAdmitCardPdf(job.payload.admitCardId, job.traceId);
    },
    { prefetch: options?.bulkPrefetch ?? 2, pollMs: 120 }
  );

  logInfo('admit-card-worker', 'startup', 'Admit card worker listening on priority & bulk queues');

  return {
    stop: async () => {
      await priorityHandle.stop();
      await bulkHandle.stop();
    },
  };
}

if (require.main === module) {
  startAdmitCardWorker()
    .then(async (handle) => {
      const recovered = await new AdmitCardService().requeueOrphanedCards(10_000).catch(() => 0);
      if (recovered > 0) {
        logInfo('admit-card-worker', 'startup', `Re-queued ${recovered} orphaned admit card(s)`);
      }
      const shutdown = async () => {
        await handle.stop();
        await getApplicationsDb().$disconnect();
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
