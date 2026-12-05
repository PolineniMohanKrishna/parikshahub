import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import { traceMiddleware, logInfo, logError, getConfig } from '@parikshahub/shared';
import { getApplicationsDb } from './db';
import { createAuthRouter } from './routes/auth.routes';
import { createExamRouter } from './routes/exam.routes';
import { createApplicationRouter } from './routes/application.routes';
import { HttpError } from './services/auth.service';

const SERVICE_NAME = 'applications-service';

export function createApplicationsApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));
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
  const port = portOverride ?? cfg.applicationsPort;
  const app = createApplicationsApp();

  const server = app.listen(port, () => {
    logInfo(SERVICE_NAME, 'startup', `Listening on port ${port}`);
  });

  return {
    app,
    server,
    port,
    stop: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
