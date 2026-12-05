import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import {
  traceMiddleware,
  logInfo,
  logError,
  getConfig,
  getBroker,
  EventTypes,
} from '@parikshahub/shared';
import { getAllocationDb } from './db';
import { createAllocationRouter } from './routes/allocation.routes';
import { AllocationHttpError, AllocationService } from './services/allocation.service';

const SERVICE_NAME = 'allocation-service';

export function createAllocationApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '5mb' }));
  app.use(traceMiddleware(SERVICE_NAME));

  const db = getAllocationDb();

  app.get('/health', async (_req, res) => {
    try {
      await db.$queryRaw`SELECT 1`;
      res.json({ status: 'ok', service: SERVICE_NAME });
    } catch (err) {
      res.status(503).json({ status: 'error', service: SERVICE_NAME, error: String(err) });
    }
  });

  app.use('/allocation', createAllocationRouter());

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AllocationHttpError) {
      res.status(err.statusCode).json({ error: err.message, traceId: req.traceId });
      return;
    }
    logError(SERVICE_NAME, req.traceId, 'Unhandled error', err);
    res.status(500).json({ error: 'Internal server error', traceId: req.traceId });
  });

  return app;
}

export async function startAllocationService(portOverride?: number) {
  const cfg = getConfig();
  const port = portOverride ?? cfg.ports.allocation;
  const app = createAllocationApp();
  const db = getAllocationDb();
  const allocationService = new AllocationService();

  const sub = await getBroker()
    .subscribeEvents(
      'allocation-service',
      [EventTypes.APPLICATION_SUBMITTED, EventTypes.CANDIDATE_PHOTO_UPDATED],
      async (event) => {
        const seen = await db.processedEvent.findUnique({ where: { eventId: event.eventId } });
        if (seen) return;

        if (event.eventType === EventTypes.APPLICATION_SUBMITTED) {
          const p = event.payload as any;
          await allocationService.ingestCandidate({
            applicationId: p.applicationId,
            userId: p.userId,
            examId: p.examId,
            fullName: p.fullName,
            districtPref1: p.districtPref1,
            districtPref2: p.districtPref2,
            districtPref3: p.districtPref3,
            needsGroundFloor: Boolean(p.needsGroundFloor),
            needsScribe: Boolean(p.needsScribe),
            photoKey: p.photoKey,
            appliedAt: p.appliedAt,
          });
        } else if (event.eventType === EventTypes.CANDIDATE_PHOTO_UPDATED) {
          const p = event.payload as { applicationId: string; photoKey: string };
          await db.candidateEligibility.updateMany({
            where: { applicationId: p.applicationId },
            data: { photoKey: p.photoKey },
          });
        }

        await db.processedEvent.create({
          data: { eventId: event.eventId, eventType: event.eventType },
        });
      }
    )
    .catch((err) => {
      logError(SERVICE_NAME, 'startup', 'Event subscription deferred', err);
      return null;
    });

  const server = app.listen(port, () => {
    logInfo(SERVICE_NAME, 'startup', `Listening on port ${port}`);
  });

  return {
    app,
    server,
    port,
    stop: async () => {
      await sub?.stop();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
