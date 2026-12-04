import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';

export interface TraceContext {
  traceId: string;
  service: string;
}

declare global {
  namespace Express {
    interface Request {
      traceId: string;
    }
  }
}

export function generateTraceId(): string {
  return `trc_${crypto.randomBytes(8).toString('hex')}`;
}

export function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID()}`;
}

export function traceMiddleware(serviceName: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const incoming = req.header('x-trace-id');
    const traceId = incoming && incoming.trim().length > 0 ? incoming.trim() : generateTraceId();
    req.traceId = traceId;
    res.setHeader('x-trace-id', traceId);
    res.setHeader('x-service-name', serviceName);
    next();
  };
}

export function logInfo(service: string, traceId: string, message: string, meta?: Record<string, unknown>) {
  console.log(JSON.stringify({
    level: 'info',
    ts: new Date().toISOString(),
    service,
    traceId,
    message,
    ...(meta ? { meta } : {}),
  }));
}

export function logError(service: string, traceId: string, message: string, err?: unknown, meta?: Record<string, unknown>) {
  console.error(JSON.stringify({
    level: 'error',
    ts: new Date().toISOString(),
    service,
    traceId,
    message,
    error: err instanceof Error ? { name: err.name, message: err.message } : err,
    ...(meta ? { meta } : {}),
  }));
}
