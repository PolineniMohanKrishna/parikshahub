import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import {
  traceMiddleware,
  logInfo,
  logError,
  getConfig,
  getBroker,
} from '@parikshahub/shared';
import { getReadModelDb } from './db';
import { createReadModelRouter } from './routes/read-model.routes';
import { ReadModelService } from './services/read-model.service';

const SERVICE_NAME = 'read-model-service';

export function createReadModelApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));
  app.use(traceMiddleware(SERVICE_NAME));

  const db = getReadModelDb();

  app.get('/health', async (_req, res) => {
    try {
      await db.$queryRaw`SELECT 1`;
      res.json({ status: 'ok', service: SERVICE_NAME });
    } catch (err) {
      res.status(503).json({ status: 'error', service: SERVICE_NAME, error: String(err) });
    }
  });

  app.use('/read', createReadModelRouter());

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    logError(SERVICE_NAME, req.traceId, 'Unhandled error', err);
    res.status(500).json({ error: 'Internal server error', traceId: req.traceId });
  });

  return app;
}

export async function startReadModelService(portOverride?: number) {
  const cfg = getConfig();
  const port = portOverride ?? cfg.ports.readModel;
  const app = createReadModelApp();
  const db = getReadModelDb();
  const service = new ReadModelService();

  const sub = await getBroker()
    .subscribeEvents('read-model-service', ['#'], async (event) => {
      const already = await db.processedEvent.findUnique({ where: { eventId: event.eventId } });
      if (already) return;

      await service.projectEvent(event);

      await db.processedEvent.create({
        data: { eventId: event.eventId, eventType: event.eventType },
      });
    })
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
