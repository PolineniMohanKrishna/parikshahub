import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { traceMiddleware, getConfig, logInfo, logError } from '@parikshahub/shared';
import { healthController } from './controllers/clock.controller';
import { createClockRouter } from './routes/clock.routes';
import { createProxyRouter } from './routes/proxy.routes';

const SERVICE_NAME = 'api-gateway';

export function createGatewayApp() {
  const app = express();
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cors());
  app.use(express.json({ limit: '10mb' }));
  app.use(traceMiddleware(SERVICE_NAME));

  app.get('/health', healthController);
  app.use('/api/clock', createClockRouter());
  app.use('/api', createProxyRouter());

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    logError(SERVICE_NAME, req.traceId, 'Unhandled error', err);
    res.status(500).json({ error: 'Internal server error', traceId: req.traceId });
  });

  return app;
}

export async function startGatewayService(portOverride?: number) {
  const cfg = getConfig();
  const port = portOverride ?? cfg.ports.gateway;
  const app = createGatewayApp();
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
