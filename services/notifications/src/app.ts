import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import {
  traceMiddleware,
  logInfo,
  logError,
  getConfig,
  getBroker,
  EventTypes,
  normalizeResultDomainEvent,
} from '@parikshahub/shared';
import { getNotificationsDb } from './db';
import { createNotificationsRouter } from './routes/notifications.routes';
import { NotificationsService, NotificationHttpError } from './services/notifications.service';

const SERVICE_NAME = 'notifications-service';

export function createNotificationsApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));
  app.use(traceMiddleware(SERVICE_NAME));

  const db = getNotificationsDb();

  app.get('/health', async (_req, res) => {
    try {
      await db.$queryRaw`SELECT 1`;
      res.json({ status: 'ok', service: SERVICE_NAME });
    } catch (err) {
      res.status(503).json({ status: 'error', service: SERVICE_NAME, error: String(err) });
    }
  });

  app.use('/notifications', createNotificationsRouter());

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof NotificationHttpError) {
      res.status(err.statusCode).json({ error: err.message, traceId: req.traceId });
      return;
    }
    logError(SERVICE_NAME, req.traceId, 'Unhandled error', err);
    res.status(500).json({ error: 'Internal server error', traceId: req.traceId });
  });

  return app;
}

export async function startNotificationsService(portOverride?: number) {
  const cfg = getConfig();
  const port = portOverride ?? cfg.ports.notifications;
  const app = createNotificationsApp();
  const db = getNotificationsDb();
  const service = new NotificationsService();

  // Ensure default PWD department subscription points at the configured simulator endpoint
  await service
    .ensureDepartmentSubscription({
      deptId: 'DEPT-PWD',
      name: 'Public Works Department',
      webhookUrl: `${cfg.urls.simulators}/sim/departments/DEPT-PWD/webhook`,
      hmacSecret: 'dept-secret-DEPT-PWD',
      active: true,
    })
    .catch(() => {});

  const sub = await getBroker()
    .subscribeEvents(
      'notifications-service',
      [
        EventTypes.APPLICATION_SUBMITTED,
        EventTypes.CANDIDATE_REALLOCATED,
        EventTypes.ADMIT_CARD_INVALIDATED,
        EventTypes.RESULT_PUBLISHED,
        EventTypes.RESULT_CORRECTED,
      ],
      async (event) => {
        const already = await db.processedEvent.findUnique({ where: { eventId: event.eventId } });
        if (already) return;

        if (event.eventType === EventTypes.APPLICATION_SUBMITTED) {
          const p = event.payload as { userId: string; fullName: string; phone: string; email: string };
          await service.syncContact({
            userId: p.userId,
            fullName: p.fullName,
            phone: p.phone,
            email: p.email,
          });
        } else if (event.eventType === EventTypes.CANDIDATE_REALLOCATED) {
          const p = event.payload as {
            applicationId: string;
            userId: string;
            centreName: string;
            shiftLabel: string;
            seatNumber: number;
            allocationVersion: number;
          };
          await service.enqueueCandidateNotification({
            recipientId: p.userId,
            eventType: event.eventType,
            referenceKey: `alloc:${p.applicationId}:v${p.allocationVersion}`,
            body: `ParikshaHub Notice: Your exam centre has changed to ${p.centreName}, ${p.shiftLabel}, Seat #${p.seatNumber}. Download updated admit card.`,
            traceId: event.traceId,
          });
        } else if (
          event.eventType === EventTypes.RESULT_PUBLISHED ||
          event.eventType === EventTypes.RESULT_CORRECTED
        ) {
          const normalized = normalizeResultDomainEvent(event);
          await service.handleResultNotificationEvent(
            event.eventId,
            event.eventType,
            normalized,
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
