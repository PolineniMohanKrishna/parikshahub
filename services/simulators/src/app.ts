import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import { traceMiddleware, logInfo, logError, getConfig } from '@parikshahub/shared';
import { createSimulatorsRouter } from './routes/simulators.routes';
import { SimHttpError } from './services/payment-gateway.service';

const SERVICE_NAME = 'simulators-service';

export function createSimulatorsApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '5mb' }));
  app.use(traceMiddleware(SERVICE_NAME));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: SERVICE_NAME });
  });

  app.use('/sim', createSimulatorsRouter());

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof SimHttpError) {
      res.status(err.statusCode).json({ error: err.message, traceId: req.traceId });
      return;
    }
    logError(SERVICE_NAME, req.traceId, 'Unhandled error', err);
    res.status(500).json({ error: 'Internal server error', traceId: req.traceId });
  });

  return app;
}

export async function startSimulatorsService(portOverride?: number) {
  const cfg = getConfig();
  const port = portOverride ?? cfg.ports.simulators;
  const app = createSimulatorsApp();
  const server = app.listen(port, () => {
    logInfo(SERVICE_NAME, 'startup', `Listening on port ${port}`);
  });
  return {
    app,
    server,
    port,
    stop: async () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
