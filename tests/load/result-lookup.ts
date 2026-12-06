import crypto from 'crypto';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://postgres@localhost:5432/parikshahub';
process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
process.env.GATEWAY_PORT = '4450';
process.env.READ_MODEL_PORT = '4455';
process.env.GATEWAY_URL = 'http://localhost:4450';
process.env.READ_MODEL_URL = 'http://localhost:4455';

import {
  signToken,
  closeInfraPool,
  getCacheClient,
} from '../../packages/shared/src/index';
import { getReadModelDb } from '../../services/read-model/src/db';
import { startReadModelService } from '../../services/read-model/src/app';
import { startGatewayService } from '../../services/gateway/src/app';

function parseArgs() {
  const args = process.argv.slice(2);
  let candidates = 300;
  let durationMs = 2000;
  let stages = [10, 25, 50, 100, 200];
  let targetUrl = '';
  for (const a of args) {
    if (a.startsWith('--candidates=')) candidates = Number(a.slice('--candidates='.length));
    else if (a.startsWith('--duration-ms=')) durationMs = Number(a.slice('--duration-ms='.length));
    else if (a.startsWith('--stages=')) stages = a.slice('--stages='.length).split(',').map(Number).filter(Boolean);
    else if (a.startsWith('--target=')) targetUrl = a.slice('--target='.length).replace(/\/$/, '');
  }
  return { candidates, durationMs, stages, targetUrl };
}

interface StageMetrics {
  concurrency: number;
  requests: number;
  ok: number;
  errors: number;
  rps: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number(sorted[idx].toFixed(2));
}

async function runStage(
  baseUrl: string,
  examId: string,
  tokens: string[],
  concurrency: number,
  durationMs: number
): Promise<StageMetrics> {
  const latencies: number[] = [];
  let ok = 0;
  let errors = 0;
  const deadline = Date.now() + durationMs;
  const started = Date.now();

  const workers = Array.from({ length: concurrency }, async (_, wIdx) => {
    let i = wIdx;
    while (Date.now() < deadline) {
      const token = tokens[i % tokens.length];
      i++;
      const t0 = performance.now();
      try {
        // 80% candidate result lookups, 20% merit list lookups (realistic result-day traffic mix)
        const path = i % 5 === 0 ? `/api/read/merit/${examId}` : `/api/read/results/mine?examId=${examId}`;
        const resp = await fetch(`${baseUrl}${path}`, {
          headers: { authorization: `Bearer ${token}` },
        });
        await resp.arrayBuffer();
        const dt = performance.now() - t0;
        latencies.push(dt);
        if (resp.ok) ok++;
        else errors++;
      } catch {
        latencies.push(performance.now() - t0);
        errors++;
      }
    }
  });

  await Promise.all(workers);
  const elapsedSec = Math.max(0.001, (Date.now() - started) / 1000);
  latencies.sort((a, b) => a - b);

  return {
    concurrency,
    requests: ok + errors,
    ok,
    errors,
    rps: Number(((ok + errors) / elapsedSec).toFixed(1)),
    p50Ms: percentile(latencies, 50),
    p95Ms: percentile(latencies, 95),
    p99Ms: percentile(latencies, 99),
    maxMs: Number((latencies[latencies.length - 1] ?? 0).toFixed(2)),
  };
}

async function main() {
  const { candidates, durationMs, stages, targetUrl } = parseArgs();
  const readDb = getReadModelDb();
  const examId = `load-exam-${crypto.randomUUID().slice(0, 8)}`;

  let stopRead: (() => Promise<void>) | null = null;
  let stopGw: (() => Promise<void>) | null = null;
  const baseUrl = targetUrl || 'http://localhost:4450';

  if (!targetUrl) {
    stopRead = (await startReadModelService()).stop;
    stopGw = (await startGatewayService()).stop;
  }

  // Seed read-model projections directly for isolated read-path benchmarking
  const tokens: string[] = [];
  const entriesData: Array<{
    examId: string;
    revision: number;
    applicationId: string;
    userId: string;
    rank: number;
    rawMarks: number;
    normalisedMarks: number;
    wrongCount: number;
    dob: string;
  }> = [];

  try {
    await readDb.readResultRevision.create({
      data: {
        examId,
        revision: 1,
        normalisationVersion: 1,
        reason: 'Load Benchmark Dataset',
        schemaVersion: 2,
        publishAt: new Date(Date.now() - 60_000),
        publishedAt: new Date(Date.now() - 60_000),
      },
    });

    for (let i = 0; i < candidates; i++) {
      const userId = `load-user-${i}`;
      entriesData.push({
        examId,
        revision: 1,
        applicationId: `load-app-${i}`,
        userId,
        rank: i + 1,
        rawMarks: Math.max(0, 145 - i * 0.1),
        normalisedMarks: Math.max(0, 145 - i * 0.1),
        wrongCount: i % 15,
        dob: '2000-01-01',
      });
      if (i < 50) {
        tokens.push(signToken({ sub: userId, role: i === 0 ? 'ADMIN' : 'CANDIDATE', email: `load${i}@test.local` }));
      }
    }
    await readDb.readMeritEntry.createMany({ data: entriesData });

    console.log(`\n=== ParikshaHub Result Lookup Load Test (entries=${candidates}, target=${baseUrl}) ===`);

    // Measure Cold vs Warm cache single-lookup improvement first
    const tCold0 = performance.now();
    await fetch(`${baseUrl}/api/read/merit/${examId}`, { headers: { authorization: `Bearer ${tokens[0]}` } });
    const coldMs = Number((performance.now() - tCold0).toFixed(2));
    const tWarm0 = performance.now();
    await fetch(`${baseUrl}/api/read/merit/${examId}`, { headers: { authorization: `Bearer ${tokens[0]}` } });
    const warmMs = Number((performance.now() - tWarm0).toFixed(2));
    console.log(`Cache Probe (/api/read/merit): cold=${coldMs}ms -> warm=${warmMs}ms`);

    const results: StageMetrics[] = [];
    for (const c of stages) {
      const metrics = await runStage(baseUrl, examId, tokens, c, durationMs);
      results.push(metrics);
    }

    console.log('\nConcurrency | Requests | OK   | Err | RPS     | p50(ms) | p95(ms) | p99(ms) | max(ms)');
    console.log('------------|----------|------|-----|---------|---------|---------|---------|--------');
    for (const r of results) {
      console.log(
        `${String(r.concurrency).padStart(11)} | ${String(r.requests).padStart(8)} | ${String(r.ok).padStart(4)} | ${String(r.errors).padStart(3)} | ${String(r.rps).padStart(7)} | ${String(r.p50Ms).padStart(7)} | ${String(r.p95Ms).padStart(7)} | ${String(r.p99Ms).padStart(7)} | ${String(r.maxMs).padStart(6)}`
      );
    }

    const saturated = results.find((r) => r.p95Ms > 250 || r.errors > r.requests * 0.01);
    if (saturated) {
      console.log(
        `\nMeasured breaking point (>250ms p95 or >1% error): concurrency=${saturated.concurrency} (p95=${saturated.p95Ms}ms, rps=${saturated.rps}, err=${saturated.errors})`
      );
    } else {
      const peak = results[results.length - 1];
      console.log(
        `\nHealthy through max tested concurrency=${peak.concurrency} (peak ${peak.rps} RPS, p95=${peak.p95Ms}ms, errors=${peak.errors})`
      );
    }
  } finally {
    await readDb.readMeritEntry.deleteMany({ where: { examId } }).catch(() => {});
    await readDb.readResultRevision.deleteMany({ where: { examId } }).catch(() => {});
    if (stopGw) await stopGw();
    if (stopRead) await stopRead();
    await getCacheClient().close().catch(() => {});
    await readDb.$disconnect();
    await closeInfraPool();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
