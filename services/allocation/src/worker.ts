import { getBroker, QueueNames, logInfo } from '@parikshahub/shared';
import { AllocationService } from './services/allocation.service';
import { getAllocationDb } from './db';

export interface AllocationJobPayload {
  runId: string;
  examId: string;
  resetExisting: boolean;
}

export async function startAllocationWorker() {
  const allocationService = new AllocationService();
  const handle = await getBroker().consumeQueue<AllocationJobPayload>(
    QueueNames.ALLOCATION_RUN,
    async (job) => {
      await allocationService.executeAllocationRun(
        job.payload.examId,
        job.payload.resetExisting,
        job.traceId,
        job.payload.runId
      );
    },
    { prefetch: 1 }
  );
  logInfo('allocation-worker', 'startup', 'Allocation worker listening on q.allocation.run');
  return handle;
}

if (require.main === module) {
  startAllocationWorker()
    .then((handle) => {
      const shutdown = async () => {
        await handle.stop();
        await getAllocationDb().$disconnect();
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
