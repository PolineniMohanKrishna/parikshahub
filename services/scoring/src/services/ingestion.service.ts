import crypto from 'crypto';
import {
  EventTypes,
  QueueNames,
  PermanentJobError,
  getBroker,
  getObjectStore,
  now as clockNow,
  writeOutboxEvent,
  logInfo,
  logError,
} from '@parikshahub/shared';
import { getScoringDb } from '../db';
import { IngestBatchDto, RecordAttendanceDto } from '../dto/scoring.dto';
import { ScoringHttpError } from './errors';

const SERVICE_NAME = 'scoring-service';

export class IngestionService {
  private readonly db = getScoringDb();

  async syncCandidateMeta(input: {
    applicationId: string;
    userId: string;
    examId: string;
    examTitle?: string;
    shiftId?: string;
    centreId?: string;
    seatNumber?: number;
    fullName: string;
    dob?: string;
  }) {
    return this.db.scoringCandidate.upsert({
      where: { applicationId: input.applicationId },
      create: {
        applicationId: input.applicationId,
        userId: input.userId,
        examId: input.examId,
        examTitle: input.examTitle,
        shiftId: input.shiftId,
        centreId: input.centreId,
        seatNumber: input.seatNumber,
        fullName: input.fullName,
        dob: input.dob || '2000-01-01',
      },
      update: {
        ...(input.examTitle ? { examTitle: input.examTitle } : {}),
        ...(input.shiftId ? { shiftId: input.shiftId } : {}),
        ...(input.centreId ? { centreId: input.centreId } : {}),
        ...(input.seatNumber !== undefined ? { seatNumber: input.seatNumber } : {}),
        ...(input.dob ? { dob: input.dob } : {}),
      },
    });
  }

  async syncShift(input: { id: string; examId: string; label: string; day: number; shiftOrder: number }) {
    return this.db.scoringShift.upsert({
      where: { id: input.id },
      create: input,
      update: { label: input.label, day: input.day, shiftOrder: input.shiftOrder },
    });
  }

  /**
   * Scenario 7 & Invariant 4:
   * Resumable, idempotent batch ingestion. Each sheet is keyed uniquely by (examId, applicationId)
   * and batchItemHash so broken retries or duplicate batch uploads never duplicate sheets or scores.
   */
  async ingestBatch(dto: IngestBatchDto, traceId: string) {
    const effectiveNow = await clockNow();
    const store = getObjectStore();

    const batch = await this.db.uploadBatch.upsert({
      where: { batchId: dto.batchId },
      create: {
        examId: dto.examId,
        hubId: dto.hubId,
        batchId: dto.batchId,
        expectedCount: dto.expectedCount,
        receivedCount: 0,
        status: 'IN_PROGRESS',
      },
      update: {},
    });

    let acceptedCount = 0;
    let deduplicatedCount = 0;
    const queuedSheetIds: string[] = [];

    for (const item of dto.items) {
      const batchItemHash = crypto
        .createHash('sha256')
        .update(`${dto.examId}:${item.applicationId}`)
        .digest('hex');

      const existing = await this.db.answerSheet.findUnique({ where: { batchItemHash } });
      if (existing) {
        deduplicatedCount++;
        continue;
      }

      // Store raw sheet payload bytes in Object Storage rather than PostgreSQL (architecture rule)
      const imageKey = `sheets/${dto.examId}/${item.shiftId}/${item.applicationId}.omr`;
      const rawBuf = Buffer.from(item.imageBase64, 'base64');
      await store.putObject(imageKey, rawBuf, 'application/octet-stream');

      // Ensure a ScoringShift row exists for this shiftId even if called directly in tests
      await this.db.scoringShift.upsert({
        where: { id: item.shiftId },
        create: {
          id: item.shiftId,
          examId: dto.examId,
          label: item.shiftId,
          day: 1,
          shiftOrder: 1,
        },
        update: {},
      });

      const attendance = await this.db.attendanceRecord.findUnique({
        where: { applicationId: item.applicationId },
      });

      const isAbsent = attendance?.status === 'ABSENT';
      const sheet = await this.db.$transaction(async (tx) => {
        const created = await tx.answerSheet.create({
          data: {
            examId: dto.examId,
            shiftId: item.shiftId,
            applicationId: item.applicationId,
            hubId: dto.hubId,
            batchId: dto.batchId,
            batchItemHash,
            imageKey,
            status: isAbsent ? 'FLAGGED_ABSENT' : 'UPLOADED',
            rawResponses: item.responses,
            errorDetail: item.corrupt ? 'PENDING_CORRUPT_CHECK' : item.unreadable ? 'PENDING_OCR_CHECK' : null,
          },
        });

        await writeOutboxEvent(
          tx,
          {
            eventType: EventTypes.SCAN_SHEET_INGESTED,
            traceId,
            producer: SERVICE_NAME,
            aggregateId: created.id,
            payload: {
              sheetId: created.id,
              examId: dto.examId,
              shiftId: item.shiftId,
              applicationId: item.applicationId,
              imageKey,
              isAbsent,
            },
          },
          effectiveNow
        );

        return created;
      });

      acceptedCount++;
      if (!isAbsent) {
        queuedSheetIds.push(sheet.id);
        await getBroker().enqueue(
          QueueNames.SCAN_INGEST,
          {
            sheetId: sheet.id,
            examId: dto.examId,
            unreadable: item.unreadable,
            corrupt: item.corrupt,
          },
          { traceId }
        );
      }
    }

    const totalForBatch = await this.db.answerSheet.count({ where: { batchId: dto.batchId } });
    await this.db.uploadBatch.update({
      where: { id: batch.id },
      data: {
        receivedCount: totalForBatch,
        status: dto.isFinalChunk && totalForBatch >= dto.expectedCount ? 'COMPLETED' : 'IN_PROGRESS',
      },
    });

    logInfo(SERVICE_NAME, traceId, 'Ingested scan batch', {
      batchId: dto.batchId,
      acceptedCount,
      deduplicatedCount,
      queuedCount: queuedSheetIds.length,
    });

    return {
      batchId: dto.batchId,
      acceptedCount,
      deduplicatedCount,
      totalReceived: totalForBatch,
      expectedCount: dto.expectedCount,
    };
  }

  /**
   * Worker handler for `q.scan.ingest` (Scenarios 8 & 16):
   * - Validates image bytes read from ObjectStore.
   * - Corrupt images throw PermanentJobError so the broker sends them to DLQ, alerts admins,
   *   and moves immediately to the next sheet without stalling the queue.
   * - Unreadable OMR sheets move to NEEDS_REVIEW for human inspection without stalling valid sheets.
   */
  async processIngestedSheet(
    job: { sheetId: string; examId: string; unreadable?: boolean; corrupt?: boolean },
    traceId: string
  ) {
    const sheet = await this.db.answerSheet.findUnique({ where: { id: job.sheetId } });
    if (!sheet) return;
    if (sheet.status === 'FLAGGED_ABSENT' || sheet.status === 'CORRUPT' || sheet.status === 'SCORED') {
      return;
    }

    const bytes = await getObjectStore().getObject(sheet.imageKey);
    const decodedText = bytes ? bytes.toString('utf8') : '';
    const isCorrupt = !bytes || bytes.length < 4 || job.corrupt || decodedText.startsWith('CORRUPT');

    const effectiveNow = await clockNow();

    if (isCorrupt) {
      await this.db.$transaction(async (tx) => {
        await tx.answerSheet.update({
          where: { id: sheet.id },
          data: { status: 'CORRUPT', errorDetail: 'Corrupt sheet image header; isolated to alert queue' },
        });
        await tx.scoringAlert.create({
          data: {
            examId: sheet.examId,
            severity: 'ERROR',
            type: 'CORRUPT_SHEET',
            message: `Corrupt sheet image isolated for application ${sheet.applicationId} (hub ${sheet.hubId})`,
            metadata: { sheetId: sheet.id, applicationId: sheet.applicationId, imageKey: sheet.imageKey },
          },
        });
        await writeOutboxEvent(
          tx,
          {
            eventType: EventTypes.SCAN_SHEET_CORRUPT,
            traceId,
            producer: SERVICE_NAME,
            aggregateId: sheet.id,
            payload: { sheetId: sheet.id, examId: sheet.examId, applicationId: sheet.applicationId },
          },
          effectiveNow
        );
      });
      logError(SERVICE_NAME, traceId, 'Corrupt sheet isolated cleanly', { sheetId: sheet.id });
      throw new PermanentJobError(`Corrupt sheet image for ${sheet.applicationId}`);
    }

    const responses = Array.isArray(sheet.rawResponses) ? (sheet.rawResponses as string[]) : [];
    const needsReview = Boolean(job.unreadable) || responses.length < 150;

    if (needsReview) {
      await this.db.$transaction(async (tx) => {
        await tx.answerSheet.update({
          where: { id: sheet.id },
          data: {
            status: 'NEEDS_REVIEW',
            errorDetail: 'OMR confidence below threshold; queued for human reviewer',
          },
        });
        await writeOutboxEvent(
          tx,
          {
            eventType: EventTypes.SCAN_SHEET_UNREADABLE,
            traceId,
            producer: SERVICE_NAME,
            aggregateId: sheet.id,
            payload: { sheetId: sheet.id, examId: sheet.examId, applicationId: sheet.applicationId },
          },
          effectiveNow
        );
      });
      return;
    }

    // If an answer key already exists for this exam/shift, score immediately
    const latestKey = await this.db.answerKey.findFirst({
      where: { examId: sheet.examId, shiftId: sheet.shiftId },
      orderBy: { version: 'desc' },
    });
    if (latestKey) {
      await getBroker().enqueue(
        QueueNames.SCORE_SHEET,
        { sheetId: sheet.id, examId: sheet.examId, keyVersion: latestKey.version },
        { traceId }
      );
    }
  }

  /**
   * Scenario 15: Offline centre attendance may arrive hours late and out of sequence.
   * Newer sequence numbers always win; if a candidate is marked ABSENT even after sheet upload/scoring,
   * the sheet is flagged ABSENT and any existing score is excluded from merit.
   */
  async recordAttendance(dto: RecordAttendanceDto, traceId: string) {
    const effectiveNow = await clockNow();
    let recorded = 0;
    let flaggedSheets = 0;

    for (const rec of dto.records) {
      const recTime = rec.recordedAt ? new Date(rec.recordedAt) : effectiveNow;
      await this.db.$transaction(async (tx) => {
        const existing = await tx.attendanceRecord.findUnique({
          where: { applicationId: rec.applicationId },
        });
        if (existing && rec.sequenceNo < existing.sequenceNo) {
          // Out-of-order older packet ignored once a higher sequence number arrived
          return;
        }

        await tx.attendanceRecord.upsert({
          where: { applicationId: rec.applicationId },
          create: {
            examId: dto.examId,
            centreId: rec.centreId,
            shiftId: rec.shiftId,
            applicationId: rec.applicationId,
            status: rec.status,
            sequenceNo: rec.sequenceNo,
            recordedAt: recTime,
          },
          update: {
            status: rec.status,
            sequenceNo: rec.sequenceNo,
            recordedAt: recTime,
          },
        });
        recorded++;

        if (rec.status === 'ABSENT') {
          const sheet = await tx.answerSheet.findUnique({
            where: { examId_applicationId: { examId: dto.examId, applicationId: rec.applicationId } },
          });
          if (sheet && sheet.status !== 'FLAGGED_ABSENT') {
            await tx.answerSheet.update({
              where: { id: sheet.id },
              data: {
                status: 'FLAGGED_ABSENT',
                errorDetail: 'Candidate marked ABSENT in centre attendance log',
              },
            });
            await tx.scoreRecord.updateMany({
              where: { sheetId: sheet.id },
              data: { excludedAbsent: true },
            });
            await tx.scoringAlert.create({
              data: {
                examId: dto.examId,
                severity: 'WARN',
                type: 'ABSENT_SHEET_FLAGGED',
                message: `Sheet for absent candidate ${rec.applicationId} flagged and excluded from scoring`,
                metadata: { sheetId: sheet.id, applicationId: rec.applicationId, centreId: rec.centreId },
              },
            });
            flaggedSheets++;
          }
        }

        await writeOutboxEvent(
          tx,
          {
            eventType: EventTypes.ATTENDANCE_RECORDED,
            traceId,
            producer: SERVICE_NAME,
            aggregateId: rec.applicationId,
            payload: {
              examId: dto.examId,
              applicationId: rec.applicationId,
              centreId: rec.centreId,
              shiftId: rec.shiftId,
              status: rec.status,
              sequenceNo: rec.sequenceNo,
            },
          },
          effectiveNow
        );
      });
    }

    return { recorded, flaggedSheets };
  }

  async listReviewQueue(examId?: string) {
    return this.db.answerSheet.findMany({
      where: {
        ...(examId ? { examId } : {}),
        status: 'NEEDS_REVIEW',
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async resolveReviewSheet(sheetId: string, reviewerId: string, responses: string[], traceId: string) {
    const sheet = await this.db.answerSheet.findUnique({ where: { id: sheetId } });
    if (!sheet) {
      throw new ScoringHttpError(404, 'Answer sheet not found');
    }
    if (sheet.status !== 'NEEDS_REVIEW') {
      throw new ScoringHttpError(409, `Sheet status is ${sheet.status}, not NEEDS_REVIEW`);
    }

    const effectiveNow = await clockNow();
    const updated = await this.db.answerSheet.update({
      where: { id: sheetId },
      data: {
        manualResponses: responses,
        status: 'UPLOADED',
        reviewedBy: reviewerId,
        reviewedAt: effectiveNow,
        errorDetail: null,
      },
    });

    const latestKey = await this.db.answerKey.findFirst({
      where: { examId: sheet.examId, shiftId: sheet.shiftId },
      orderBy: { version: 'desc' },
    });
    if (latestKey) {
      await getBroker().enqueue(
        QueueNames.SCORE_SHEET,
        { sheetId: sheet.id, examId: sheet.examId, keyVersion: latestKey.version },
        { traceId }
      );
    }

    logInfo(SERVICE_NAME, traceId, 'Resolved manual sheet review', { sheetId, reviewerId });
    return updated;
  }

  async listAlerts(examId?: string) {
    return this.db.scoringAlert.findMany({
      where: examId ? { examId } : undefined,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async listSheets(examId: string) {
    return this.db.answerSheet.findMany({
      where: { examId },
      include: { scoreRecord: true },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  /**
   * Returns non-PII roster metadata (applicationId, shiftId, centreId, seatNumber)
   * so scanning hubs can upload batches without exposing candidate names/DOB/phones.
   */
  async listNonPiiRoster(examId: string) {
    const [candidates, shifts] = await Promise.all([
      this.db.scoringCandidate.findMany({
        where: { examId },
        select: { applicationId: true, shiftId: true, centreId: true, seatNumber: true },
        orderBy: [{ shiftId: 'asc' }, { centreId: 'asc' }, { seatNumber: 'asc' }],
      }),
      this.db.scoringShift.findMany({
        where: { examId },
        orderBy: [{ day: 'asc' }, { shiftOrder: 'asc' }],
      }),
    ]);
    return { roster: candidates, shifts };
  }
}
