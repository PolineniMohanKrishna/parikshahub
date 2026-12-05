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
import { getApplicationsDb } from './db';
import { createAuthRouter } from './routes/auth.routes';
import { createExamRouter } from './routes/exam.routes';
import { createApplicationRouter } from './routes/application.routes';
import { createPaymentRouter } from './routes/payment.routes';
import { createAdmitCardRouter } from './routes/admit-card.routes';
import { HttpError } from './services/auth.service';
import { PaymentService } from './services/payment.service';
import { AdmitCardService, SeatAssignmentEventPayload } from './services/admit-card.service';

const SERVICE_NAME = 'applications-service';

export function createApplicationsApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '5mb' }));
  app.use(traceMiddleware(SERVICE_NAME));

  const db = getApplicationsDb();

  app.get('/health', async (_req, res) => {
    try {
      await db.$queryRaw`SELECT 1`;
      res.json({ status: 'ok', service: SERVICE_NAME });
    } catch (err) {
      res.status(503).json({ status: 'error', service: SERVICE_NAME, error: String(err) });
    }
  });

  app.use('/auth', createAuthRouter());
  app.use('/exams', createExamRouter());
  app.use('/applications', createApplicationRouter());
  app.use('/payments', createPaymentRouter());
  app.use('/admit-cards', createAdmitCardRouter());

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.statusCode).json({ error: err.message, traceId: req.traceId });
      return;
    }
    logError(SERVICE_NAME, req.traceId, 'Unhandled error', err);
    res.status(500).json({ error: 'Internal server error', traceId: req.traceId });
  });

  return app;
}

export async function startApplicationsService(portOverride?: number) {
  const cfg = getConfig();
  const port = portOverride ?? cfg.ports.applications;
  const app = createApplicationsApp();
  const db = getApplicationsDb();
  const paymentService = new PaymentService();
  const admitCardService = new AdmitCardService();

  const sub = await getBroker()
    .subscribeEvents(
      'applications-service',
      [
        EventTypes.OBJECTION_UPHELD,
        EventTypes.CANDIDATE_ALLOCATED,
        EventTypes.CANDIDATE_REALLOCATED,
      ],
      async (event) => {
        const already = await db.processedEvent.findUnique({ where: { eventId: event.eventId } });
        if (already) return;

        if (event.eventType === EventTypes.OBJECTION_UPHELD) {
          const payload = event.payload as { objectionId: string; paymentId?: string };
          const ref = payload.paymentId || payload.objectionId;
          if (ref) {
            await paymentService.processIdempotentRefund(ref, event.traceId).catch((err) => {
              if (err instanceof HttpError && err.statusCode === 404 && !payload.paymentId) {
                return;
              }
              throw err;
            });
          }
        } else if (event.eventType === EventTypes.CANDIDATE_ALLOCATED) {
          await admitCardService.handleSeatAssignment(
            event.payload as SeatAssignmentEventPayload,
            false,
            event.traceId
          );
        } else if (event.eventType === EventTypes.CANDIDATE_REALLOCATED) {
          await admitCardService.handleSeatAssignment(
            event.payload as SeatAssignmentEventPayload,
            true,
            event.traceId
          );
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
