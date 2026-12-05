import {
  EventTypes,
  QueueNames,
  getBroker,
  now as clockNow,
  writeOutboxEvent,
  logInfo,
} from '@parikshahub/shared';
import { getScoringDb } from '../db';
import { PublishAnswerKeyDto, ScoreExamDto } from '../dto/scoring.dto';
import {
  AnswerKeyQuestion,
  QuestionDeltaItem,
  buildDefaultKeyQuestions,
  computeNormalisationSummary,
  computeNormalisedMark,
  scoreResponsesAgainstKey,
} from './scoring-engine';
import { ScoringHttpError } from './errors';

const SERVICE_NAME = 'scoring-service';

export class KeyScoringService {
  private readonly db = getScoringDb();

  /**
   * Publishes a versioned answer key consistently across ALL shifts of an exam
   * so one shift is never left behind on an older key version.
   */
  async publishAnswerKey(dto: PublishAnswerKeyDto, createdBy: string, traceId: string) {
    const effectiveNow = await clockNow();

    const knownShifts = await this.db.scoringShift.findMany({
      where: { examId: dto.examId },
      orderBy: [{ day: 'asc' }, { shiftOrder: 'asc' }],
    });
    const sheetShifts = await this.db.answerSheet.findMany({
      where: { examId: dto.examId },
      distinct: ['shiftId'],
      select: { shiftId: true },
    });

    const shiftIdSet = new Set<string>([
      ...(dto.shiftIds || []),
      ...knownShifts.map((s) => s.id),
      ...sheetShifts.map((s) => s.shiftId),
    ]);
    if (shiftIdSet.size === 0) {
      throw new ScoringHttpError(400, 'No shifts found for exam to publish answer key');
    }

    const latestAgg = await this.db.answerKey.aggregate({
      where: { examId: dto.examId },
      _max: { version: true },
    });
    const nextVersion = (latestAgg._max.version || 0) + 1;

    const publishedKeys = await this.db.$transaction(async (tx) => {
      const createdKeys = [];
      for (const shiftId of shiftIdSet) {
        let baseQuestions: AnswerKeyQuestion[];

        if (dto.shiftOverrides?.[shiftId]) {
          baseQuestions = dto.shiftOverrides[shiftId].questions;
        } else if (dto.questions) {
          baseQuestions = dto.questions;
        } else {
          const prevKey = await tx.answerKey.findFirst({
            where: { examId: dto.examId, shiftId },
            orderBy: { version: 'desc' },
          });
          baseQuestions = prevKey
            ? (prevKey.questions as unknown as AnswerKeyQuestion[])
            : buildDefaultKeyQuestions();
        }

        // Apply partial question updates cleanly on top of previous/base key (Scenario 10)
        if (dto.questionUpdates && dto.questionUpdates.length > 0) {
          const map = new Map(baseQuestions.map((q) => [q.q, { ...q }]));
          for (const upd of dto.questionUpdates) {
            if (!upd.shiftId || upd.shiftId === shiftId) {
              map.set(upd.q, {
                q: upd.q,
                correctOptions: upd.correctOptions,
                dropped: upd.dropped,
              });
            }
          }
          baseQuestions = [...map.values()].sort((a, b) => a.q - b.q);
        }

        const key = await tx.answerKey.create({
          data: {
            examId: dto.examId,
            shiftId,
            version: nextVersion,
            kind: dto.kind,
            questions: baseQuestions as any,
            notes: dto.notes,
            createdBy,
            publishedAt: effectiveNow,
          },
        });
        createdKeys.push(key);
      }

      await writeOutboxEvent(
        tx,
        {
          eventType: EventTypes.ANSWER_KEY_PUBLISHED,
          traceId,
          producer: SERVICE_NAME,
          aggregateId: dto.examId,
          payload: {
            examId: dto.examId,
            version: nextVersion,
            kind: dto.kind,
            shiftCount: shiftIdSet.size,
            shiftIds: [...shiftIdSet],
          },
        },
        effectiveNow
      );

      return createdKeys;
    });

    // Queue all eligible (non-absent, non-corrupt, non-pending-review) sheets for (re)scoring
    const sheets = await this.db.answerSheet.findMany({
      where: {
        examId: dto.examId,
        status: { in: ['UPLOADED', 'SCORED'] },
      },
      select: { id: true, examId: true },
    });

    const broker = getBroker();
    for (const sheet of sheets) {
      await broker.enqueue(
        QueueNames.SCORE_SHEET,
        { sheetId: sheet.id, examId: sheet.examId, keyVersion: nextVersion },
        { traceId }
      );
    }

    logInfo(SERVICE_NAME, traceId, 'Published answer key across shifts', {
      examId: dto.examId,
      version: nextVersion,
      kind: dto.kind,
      queuedSheets: sheets.length,
    });

    return {
      version: nextVersion,
      kind: dto.kind,
      shiftsUpdated: shiftIdSet.size,
      queuedSheets: sheets.length,
      keys: publishedKeys,
    };
  }

  async listKeys(examId: string) {
    return this.db.answerKey.findMany({
      where: { examId },
      orderBy: [{ version: 'desc' }, { shiftId: 'asc' }],
    });
  }

  /**
   * Worker handler for `q.score.sheet` (Invariants 4 & 5, Scenarios 10 & 11):
   * - Idempotent per (sheetId, keyVersion): crashed workers never double-score or skip sheets.
   * - Excludes FLAGGED_ABSENT / CORRUPT / NEEDS_REVIEW sheets automatically.
   * - Records exact imageKey, keyVersion, and question-level change breakdown vs provisional key.
   */
  async scoreSingleSheet(
    job: { sheetId: string; examId: string; keyVersion: number },
    traceId: string
  ): Promise<{ scored: boolean }> {
    const sheet = await this.db.answerSheet.findUnique({ where: { id: job.sheetId } });
    if (!sheet) return { scored: false };
    if (sheet.status !== 'UPLOADED' && sheet.status !== 'SCORED') {
      return { scored: false };
    }

    const attendance = await this.db.attendanceRecord.findUnique({
      where: { applicationId: sheet.applicationId },
    });
    if (attendance?.status === 'ABSENT') {
      await this.db.answerSheet.update({
        where: { id: sheet.id },
        data: { status: 'FLAGGED_ABSENT' },
      });
      await this.db.scoreRecord.updateMany({
        where: { sheetId: sheet.id },
        data: { excludedAbsent: true },
      });
      return { scored: false };
    }

    const existingScore = await this.db.scoreRecord.findUnique({
      where: { applicationId: sheet.applicationId },
    });
    if (existingScore && existingScore.keyVersion >= job.keyVersion) {
      return { scored: false };
    }

    const key = await this.db.answerKey.findUnique({
      where: {
        examId_shiftId_version: {
          examId: sheet.examId,
          shiftId: sheet.shiftId,
          version: job.keyVersion,
        },
      },
    });
    if (!key) {
      throw new ScoringHttpError(404, `AnswerKey v${job.keyVersion} missing for shift ${sheet.shiftId}`);
    }

    const responses = (
      Array.isArray(sheet.manualResponses) ? sheet.manualResponses : sheet.rawResponses
    ) as string[];
    const keyQuestions = key.questions as unknown as AnswerKeyQuestion[];
    const previousBreakdown = existingScore
      ? (existingScore.questionBreakdown as unknown as QuestionDeltaItem[])
      : undefined;

    const result = scoreResponsesAgainstKey(responses, keyQuestions, previousBreakdown);
    const candidate = await this.db.scoringCandidate.findUnique({
      where: { applicationId: sheet.applicationId },
    });
    const effectiveNow = await clockNow();

    await this.db.$transaction(async (tx) => {
      const provisionalMarks = existingScore
        ? existingScore.provisionalMarks ?? existingScore.rawMarks
        : result.rawMarks;
      const provisionalKeyVersion = existingScore
        ? existingScore.provisionalKeyVersion ?? existingScore.keyVersion
        : job.keyVersion;

      // Only store questions whose outcome/marks changed between key versions, keeping DB lean
      const changedBreakdown = result.perQuestion.filter((q) => q.reason !== undefined);

      await tx.scoreRecord.upsert({
        where: { applicationId: sheet.applicationId },
        create: {
          examId: sheet.examId,
          shiftId: sheet.shiftId,
          applicationId: sheet.applicationId,
          userId: candidate?.userId || sheet.applicationId,
          sheetId: sheet.id,
          imageKey: sheet.imageKey,
          keyVersion: job.keyVersion,
          normalisationVersion: existingScore?.normalisationVersion ?? 0,
          correctCount: result.correctCount,
          wrongCount: result.wrongCount,
          blankCount: result.blankCount,
          droppedCount: result.droppedCount,
          rawMarks: result.rawMarks,
          normalisedMarks: result.rawMarks,
          excludedAbsent: false,
          provisionalMarks,
          provisionalKeyVersion,
          questionBreakdown: (existingScore ? changedBreakdown : result.perQuestion.slice(0, 15)) as any,
          scoredAt: effectiveNow,
        },
        update: {
          keyVersion: job.keyVersion,
          correctCount: result.correctCount,
          wrongCount: result.wrongCount,
          blankCount: result.blankCount,
          droppedCount: result.droppedCount,
          rawMarks: result.rawMarks,
          normalisedMarks: result.rawMarks,
          provisionalMarks,
          provisionalKeyVersion,
          questionBreakdown: (changedBreakdown.length > 0 ? changedBreakdown : result.perQuestion.slice(0, 15)) as any,
          scoredAt: effectiveNow,
        },
      });

      await tx.answerSheet.update({
        where: { id: sheet.id },
        data: { status: 'SCORED' },
      });

      await writeOutboxEvent(
        tx,
        {
          eventType: EventTypes.SHEET_SCORED,
          traceId,
          producer: SERVICE_NAME,
          aggregateId: sheet.applicationId,
          payload: {
            examId: sheet.examId,
            shiftId: sheet.shiftId,
            applicationId: sheet.applicationId,
            sheetId: sheet.id,
            imageKey: sheet.imageKey,
            keyVersion: job.keyVersion,
            rawMarks: result.rawMarks,
          },
        },
        effectiveNow
      );
    });

    return { scored: true };
  }

  /**
   * Scores any remaining unscored sheets synchronously (useful for admin button) and recomputes
   * shift normalisation across all active non-absent ScoreRecords.
   */
  async scoreAndNormaliseExam(
    dto: ScoreExamDto,
    traceId: string,
    kind: 'PROVISIONAL' | 'FINAL' | 'CORRECTED' = 'FINAL',
    reason?: string
  ) {
    const latestKey = await this.db.answerKey.findFirst({
      where: { examId: dto.examId },
      orderBy: { version: 'desc' },
    });
    if (!latestKey) {
      throw new ScoringHttpError(400, 'Publish an answer key before scoring');
    }

    const sheets = await this.db.answerSheet.findMany({
      where: { examId: dto.examId, status: { in: ['UPLOADED', 'SCORED'] } },
      select: { id: true, examId: true },
    });
    for (const s of sheets) {
      await this.scoreSingleSheet(
        { sheetId: s.id, examId: s.examId, keyVersion: latestKey.version },
        traceId
      );
    }

    return this.recomputeNormalisation(dto.examId, traceId, {
      kind,
      reason,
      faultyShiftId: dto.faultyShiftId,
      faultyOffset: dto.faultyOffset,
    });
  }

  async recomputeNormalisation(
    examId: string,
    traceId: string,
    options?: {
      kind?: 'PROVISIONAL' | 'FINAL' | 'CORRECTED';
      reason?: string;
      faultyShiftId?: string;
      faultyOffset?: number;
    }
  ) {
    const activeScores = await this.db.scoreRecord.findMany({
      where: { examId, excludedAbsent: false },
      orderBy: { applicationId: 'asc' },
    });
    if (activeScores.length === 0) {
      throw new ScoringHttpError(400, 'No scored non-absent answer sheets found for normalisation');
    }

    const byShift: Record<string, number[]> = {};
    for (const sc of activeScores) {
      if (!byShift[sc.shiftId]) byShift[sc.shiftId] = [];
      byShift[sc.shiftId].push(sc.rawMarks);
    }

    const summary = computeNormalisationSummary(byShift);
    const maxAgg = await this.db.normalisationRun.aggregate({
      where: { examId },
      _max: { version: true },
    });
    const nextVersion = (maxAgg._max.version || 0) + 1;
    const effectiveNow = await clockNow();

    const run = await this.db.$transaction(async (tx) => {
      const created = await tx.normalisationRun.create({
        data: {
          examId,
          version: nextVersion,
          kind: options?.kind || 'FINAL',
          shiftStats: summary as any,
          reason: options?.reason || (options?.faultyShiftId ? 'Initial normalisation (with shift error)' : 'Standard cross-shift z-score normalisation'),
          computedAt: effectiveNow,
        },
      });

      for (const sc of activeScores) {
        const offset =
          options?.faultyShiftId && sc.shiftId === options.faultyShiftId
            ? options.faultyOffset ?? 0
            : 0;
        const norm = computeNormalisedMark(
          sc.rawMarks,
          summary.shifts[sc.shiftId],
          summary.overall,
          offset
        );
        await tx.scoreRecord.update({
          where: { id: sc.id },
          data: {
            normalisedMarks: norm,
            normalisationVersion: nextVersion,
          },
        });
      }

      await writeOutboxEvent(
        tx,
        {
          eventType: EventTypes.NORMALISATION_UPDATED,
          traceId,
          producer: SERVICE_NAME,
          aggregateId: examId,
          payload: {
            examId,
            normalisationVersion: nextVersion,
            kind: created.kind,
            count: activeScores.length,
          },
        },
        effectiveNow
      );

      return created;
    });

    logInfo(SERVICE_NAME, traceId, 'Recomputed cross-shift normalisation', {
      examId,
      version: nextVersion,
      scoredCount: activeScores.length,
    });

    return { normalisationRun: run, scoredCount: activeScores.length };
  }
}
