import { getBroker, QueueNames, logInfo } from '@parikshahub/shared';
import { IngestionService } from './services/ingestion.service';
import { KeyScoringService } from './services/key-scoring.service';
import { getScoringDb } from './db';

export interface ScanIngestJobPayload {
  sheetId: string;
  examId: string;
  unreadable?: boolean;
  corrupt?: boolean;
}

export interface ScoreSheetJobPayload {
  sheetId: string;
  examId: string;
  keyVersion: number;
}

export async function startScoringWorker(options?: {
  ingestPrefetch?: number;
  scorePrefetch?: number;
  scoreDelayMs?: number;
}) {
  const ingestion = new IngestionService();
  const keyScoring = new KeyScoringService();
  const broker = getBroker();

  const ingestHandle = await broker.consumeQueue<ScanIngestJobPayload>(
    QueueNames.SCAN_INGEST,
    async (job) => {
      await ingestion.processIngestedSheet(job.payload, job.traceId);
    },
    { prefetch: options?.ingestPrefetch ?? 5, pollMs: 60 }
  );

  const scoreHandle = await broker.consumeQueue<ScoreSheetJobPayload>(
    QueueNames.SCORE_SHEET,
    async (job) => {
      if (options?.scoreDelayMs) {
        await new Promise((r) => setTimeout(r, options.scoreDelayMs));
      }
      await keyScoring.scoreSingleSheet(job.payload, job.traceId);
    },
    { prefetch: options?.scorePrefetch ?? 5, pollMs: 60 }
  );

  logInfo('scoring-worker', 'startup', 'Scoring worker listening on q.scan.ingest & q.score.sheet');

  return {
    stop: async () => {
      await ingestHandle.stop();
      await scoreHandle.stop();
    },
  };
}

if (require.main === module) {
  startScoringWorker()
    .then((handle) => {
      const shutdown = async () => {
        await handle.stop();
        await getScoringDb().$disconnect();
        process.exit(0);
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
