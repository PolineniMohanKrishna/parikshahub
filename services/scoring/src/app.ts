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
import { getScoringDb } from './db';
import { createScoringRouter } from './routes/scoring.routes';
import { IngestionService } from './services/ingestion.service';
import { ObjectionResultService } from './services/objection-result.service';
import { ScoringHttpError } from './services/errors';

const SERVICE_NAME = 'scoring-service';

export function createScoringApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '10mb' }));
  app.use(traceMiddleware(SERVICE_NAME));

  const db = getScoringDb();

  app.get('/health', async (_req, res) => {
    try {
      await db.$queryRaw`SELECT 1`;
      res.json({ status: 'ok', service: SERVICE_NAME });
    } catch (err) {
      res.status(503).json({ status: 'error', service: SERVICE_NAME, error: String(err) });
    }
  });

  app.use('/scoring', createScoringRouter());

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ScoringHttpError) {
      res.status(err.statusCode).json({ error: err.message, traceId: req.traceId });
      return;
    }
    logError(SERVICE_NAME, req.traceId, 'Unhandled error', err);
    res.status(500).json({ error: 'Internal server error', traceId: req.traceId });
  });

  return app;
}

export async function startScoringService(portOverride?: number) {
  const cfg = getConfig();
  const port = portOverride ?? cfg.ports.scoring;
  const app = createScoringApp();
  const db = getScoringDb();
  const ingestion = new IngestionService();
  const objResults = new ObjectionResultService();

  const sub = await getBroker()
    .subscribeEvents(
      'scoring-service',
      [
        EventTypes.APPLICATION_SUBMITTED,
        EventTypes.CANDIDATE_ALLOCATED,
        EventTypes.CANDIDATE_REALLOCATED,
        EventTypes.PAYMENT_CONFIRMED,
      ],
      async (event) => {
        const already = await db.processedEvent.findUnique({ where: { eventId: event.eventId } });
        if (already) return;

        if (event.eventType === EventTypes.APPLICATION_SUBMITTED) {
          const p = event.payload as {
            applicationId: string;
            userId: string;
            examId: string;
            fullName: string;
            dob?: string;
          };
          await ingestion.syncCandidateMeta({
            applicationId: p.applicationId,
            userId: p.userId,
            examId: p.examId,
            fullName: p.fullName,
            dob: p.dob,
          });
        } else if (
          event.eventType === EventTypes.CANDIDATE_ALLOCATED ||
          event.eventType === EventTypes.CANDIDATE_REALLOCATED
        ) {
          const p = event.payload as {
            examId: string;
            applicationId: string;
            userId: string;
            fullName: string;
            centreId: string;
            shiftId: string;
            shiftLabel: string;
            seatNumber: number;
          };
          await ingestion.syncShift({
            id: p.shiftId,
            examId: p.examId,
            label: p.shiftLabel,
            day: 1,
            shiftOrder: 1,
          });
          await ingestion.syncCandidateMeta({
            applicationId: p.applicationId,
            userId: p.userId,
            examId: p.examId,
            shiftId: p.shiftId,
            centreId: p.centreId,
            seatNumber: p.seatNumber,
            fullName: p.fullName,
          });
        } else if (event.eventType === EventTypes.PAYMENT_CONFIRMED) {
          const p = event.payload as { purpose: string; referenceId: string; paymentId: string };
          await objResults.markObjectionPaid(p);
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
