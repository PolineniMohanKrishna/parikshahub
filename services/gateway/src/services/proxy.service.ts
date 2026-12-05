import { Request, Response } from 'express';
import { getConfig } from '@parikshahub/shared';

export async function proxyRequest(req: Request, res: Response, targetBaseUrl: string, targetPath: string) {
  try {
    const url = `${targetBaseUrl}${targetPath}`;
    const headers: Record<string, string> = {
      'x-trace-id': req.traceId,
    };
    if (req.header('authorization')) {
      headers['authorization'] = req.header('authorization')!;
    }
    if (req.header('content-type')) {
      headers['content-type'] = req.header('content-type')!;
    }

    const hasBody = !['GET', 'HEAD'].includes(req.method.toUpperCase());
    const resp = await fetch(url, {
      method: req.method,
      headers,
      body: hasBody && req.body !== undefined ? JSON.stringify(req.body) : undefined,
    });

    const contentType = resp.headers.get('content-type') || 'application/json';
    res.status(resp.status).setHeader('content-type', contentType);
    const traceHeader = resp.headers.get('x-trace-id');
    if (traceHeader) res.setHeader('x-trace-id', traceHeader);

    const buf = Buffer.from(await resp.arrayBuffer());
    res.send(buf);
  } catch (err) {
    res.status(502).json({
      error: 'Upstream service unavailable',
      detail: err instanceof Error ? err.message : String(err),
      traceId: req.traceId,
    });
  }
}

export async function checkUpstreamHealth() {
  const cfg = getConfig();
  const targets = [
    ['applications', cfg.urls.applications],
    ['allocation', cfg.urls.allocation],
    ['scoring', cfg.urls.scoring],
    ['notifications', cfg.urls.notifications],
    ['read-model', cfg.urls.readModel],
    ['simulators', cfg.urls.simulators],
  ] as const;
  const checks: Record<string, string> = {};
  for (const [name, url] of targets) {
    try {
      const r = await fetch(`${url}/health`);
      checks[name] = r.ok ? 'ok' : `http_${r.status}`;
    } catch {
      checks[name] = 'down';
    }
  }
  return checks;
}
