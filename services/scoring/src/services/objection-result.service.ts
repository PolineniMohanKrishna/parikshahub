import {
  EventTypes,
  now as clockNow,
  writeOutboxEvent,
  logInfo,
} from '@parikshahub/shared';
import { getScoringDb } from '../db';
import {
  CorrectResultDto,
  FileObjectionDto,
  PublishResultDto,
  ResolveObjectionDto,
} from '../dto/scoring.dto';
import { rankMeritCandidates } from './scoring-engine';
import { KeyScoringService } from './key-scoring.service';
import { ScoringHttpError } from './errors';

const SERVICE_NAME = 'scoring-service';

export class ObjectionResultService {
  private readonly db = getScoringDb();
  private readonly keyScoring = new KeyScoringService();

  /**
   * Scenario 9: Candidate files an objection for ₹100.
   * Remains PENDING_PAYMENT until PAYMENT_CONFIRMED event arrives from applications-service
   * (or immediately OPEN when skipPaymentForTest is explicitly set in unit/sim setups).
   */
  async fileObjection(candidateId: string, dto: FileObjectionDto, traceId: string) {
    const existing = await this.db.objection.findUnique({
      where: {
        examId_shiftId_questionNo_candidateId: {
          examId: dto.examId,
          shiftId: dto.shiftId,
          questionNo: dto.questionNo,
          candidateId,
        },
      },
    });
    if (existing) {
      return existing;
    }

    const effectiveNow = await clockNow();
    const isPaidImmediate = Boolean(dto.skipPaymentForTest);

    return this.db.$transaction(async (tx) => {
      const created = await tx.objection.create({
        data: {
          examId: dto.examId,
          shiftId: dto.shiftId,
          questionNo: dto.questionNo,
          candidateId,
          applicationId: dto.applicationId,
          reasonText: dto.reasonText,
          feeAmount: 100,
          paymentStatus: isPaidImmediate ? 'PAID' : 'PENDING',
          status: isPaidImmediate ? 'OPEN' : 'PENDING_PAYMENT',
        },
      });

      await writeOutboxEvent(
        tx,
        {
          eventType: EventTypes.OBJECTION_FILED,
          traceId,
          producer: SERVICE_NAME,
          aggregateId: created.id,
          payload: {
            objectionId: created.id,
            examId: created.examId,
            shiftId: created.shiftId,
            questionNo: created.questionNo,
            candidateId,
          },
        },
        effectiveNow
      );

      return created;
    });
  }

  async markObjectionPaid(payload: {
    purpose: string;
    referenceId: string;
    paymentId: string;
  }) {
    if (payload.purpose !== 'OBJECTION_FEE') return;
    await this.db.objection.updateMany({
      where: { id: payload.referenceId, status: 'PENDING_PAYMENT' },
      data: {
        paymentId: payload.paymentId,
        paymentStatus: 'PAID',
        status: 'OPEN',
      },
    });
  }

  async listObjections(examId?: string, status?: string) {
    return this.db.objection.findMany({
      where: {
        ...(examId ? { examId } : {}),
        ...(status ? { status } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async listMyObjections(candidateId: string) {
    return this.db.objection.findMany({
      where: { candidateId },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Subject Expert resolves an objection.
   * Upholding records UPHELD + emits `objection.upheld` inside the outbox so applications-service
   * executes an idempotent once-only ₹100 refund (Invariant 1, Scenario 9).
   */
  async resolveObjection(
    objectionId: string,
    expertId: string,
    dto: ResolveObjectionDto,
    traceId: string
  ) {
    const existing = await this.db.objection.findUnique({ where: { id: objectionId } });
    if (!existing) {
      throw new ScoringHttpError(404, 'Objection not found');
    }
    if (existing.status === 'PENDING_PAYMENT') {
      throw new ScoringHttpError(409, 'Objection fee payment is still pending');
    }
    if (existing.status === 'UPHELD' || existing.status === 'REJECTED') {
      return existing;
    }

    const effectiveNow = await clockNow();
    const resolved = await this.db.$transaction(async (tx) => {
      const updated = await tx.objection.update({
        where: { id: objectionId },
        data: {
          status: dto.decision,
          expertNote: dto.expertNote,
          resolvedBy: expertId,
          resolvedAt: effectiveNow,
          ...(dto.decision === 'UPHELD' && existing.paymentStatus === 'PAID'
            ? { paymentStatus: 'REFUNDED' }
            : {}),
        },
      });

      await writeOutboxEvent(
        tx,
        {
          eventType: dto.decision === 'UPHELD' ? EventTypes.OBJECTION_UPHELD : EventTypes.OBJECTION_REJECTED,
          traceId,
          producer: SERVICE_NAME,
          aggregateId: updated.id,
          payload: {
            objectionId: updated.id,
            examId: updated.examId,
            shiftId: updated.shiftId,
            questionNo: updated.questionNo,
            candidateId: updated.candidateId,
            paymentId: updated.paymentId || undefined,
            decision: dto.decision,
            expertNote: dto.expertNote,
          },
        },
        effectiveNow
      );

      return updated;
    });

    logInfo(SERVICE_NAME, traceId, 'Resolved objection', {
      objectionId,
      decision: dto.decision,
    });
    return resolved;
  }

  /**
   * Invariant 6:
   *  - Refuses publication if any non-absent uploaded sheets are still unscored against latest FINAL key.
   *  - Refuses publication while NEEDS_REVIEW sheets remain unresolved (unless override explicitly passed),
   *    resolving the documented tension between bulk scoring throughput and publish correctness.
   *  - Locks visibility behind `publishAt` checked against simulated clock (`clockNow()`).
   */
  async publishResult(dto: PublishResultDto, traceId: string) {
    const finalKey = await this.db.answerKey.findFirst({
      where: { examId: dto.examId, kind: 'FINAL' },
      orderBy: { version: 'desc' },
    });
    if (!finalKey) {
      throw new ScoringHttpError(409, 'Cannot publish results without a FINAL answer key');
    }

    const pendingReviewCount = await this.db.answerSheet.count({
      where: { examId: dto.examId, status: 'NEEDS_REVIEW' },
    });
    if (pendingReviewCount > 0 && !dto.allowPendingReviewOverride) {
      throw new ScoringHttpError(
        409,
        `Cannot publish final result while ${pendingReviewCount} sheet(s) remain in manual review queue`
      );
    }

    // Score and normalise cleanly against FINAL key before generating merit revision
    await this.keyScoring.scoreAndNormaliseExam(
      { examId: dto.examId, faultyShiftId: dto.faultyShiftId, faultyOffset: dto.faultyOffset },
      traceId,
      'FINAL',
      dto.reason
    );

    const unscoredPresent = await this.db.answerSheet.count({
      where: { examId: dto.examId, status: 'UPLOADED' },
    });
    if (unscoredPresent > 0) {
      throw new ScoringHttpError(
        409,
        `Cannot publish: ${unscoredPresent} sheet(s) still await scoring against FINAL key v${finalKey.version}`
      );
    }

    const activeScores = await this.db.scoreRecord.findMany({
      where: { examId: dto.examId, excludedAbsent: false },
    });
    if (activeScores.length === 0) {
      throw new ScoringHttpError(400, 'No eligible scored sheets to publish');
    }

    const candidates = await this.db.scoringCandidate.findMany({
      where: { examId: dto.examId },
    });
    const dobMap = new Map(candidates.map((c) => [c.applicationId, c.dob]));

    const latestNorm = await this.db.normalisationRun.findFirst({
      where: { examId: dto.examId },
      orderBy: { version: 'desc' },
    });
    const normVersion = latestNorm?.version || 1;

    const maxRevAgg = await this.db.resultRevision.aggregate({
      where: { examId: dto.examId },
      _max: { revision: true },
    });
    const nextRevision = (maxRevAgg._max.revision || 0) + 1;
    const effectiveNow = await clockNow();
    const publishAt = dto.publishAt ? new Date(dto.publishAt) : effectiveNow;
    const isLiveNow = effectiveNow.getTime() >= publishAt.getTime();

    const ranked = rankMeritCandidates(
      activeScores.map((s) => ({
        applicationId: s.applicationId,
        userId: s.userId,
        shiftId: s.shiftId,
        rawMarks: s.rawMarks,
        normalisedMarks: s.normalisedMarks,
        wrongCount: s.wrongCount,
        dob: dobMap.get(s.applicationId) || '2000-01-01',
      }))
    );

    const prevMerits =
      nextRevision > 1
        ? await this.db.meritEntry.findMany({
            where: { examId: dto.examId, revision: nextRevision - 1 },
          })
        : [];
    const prevMap = new Map(prevMerits.map((m) => [m.applicationId, m]));

    const revisionRecord = await this.db.$transaction(async (tx) => {
      const rev = await tx.resultRevision.create({
        data: {
          examId: dto.examId,
          revision: nextRevision,
          normalisationVersion: normVersion,
          keySummary: `Final Key v${finalKey.version}`,
          reason: dto.reason,
          publishAt,
          publishedAt: isLiveNow ? effectiveNow : null,
          status: isLiveNow ? 'PUBLISHED' : 'SCHEDULED',
        },
      });

      for (const entry of ranked) {
        const prev = prevMap.get(entry.applicationId);
        await tx.meritEntry.create({
          data: {
            examId: dto.examId,
            revision: nextRevision,
            applicationId: entry.applicationId,
            userId: entry.userId,
            shiftId: entry.shiftId,
            rank: entry.rank,
            rawMarks: entry.rawMarks,
            normalisedMarks: entry.normalisedMarks,
            wrongCount: entry.wrongCount,
            dob: entry.dob,
            previousMarks: prev ? prev.normalisedMarks : null,
            previousRank: prev ? prev.rank : null,
            reason: prev ? dto.reason : null,
          },
        });
      }

      if (isLiveNow) {
        await writeOutboxEvent(
          tx,
          {
            eventType: nextRevision === 1 ? EventTypes.RESULT_PUBLISHED : EventTypes.RESULT_CORRECTED,
            traceId,
            producer: SERVICE_NAME,
            aggregateId: dto.examId,
            payload: {
              examId: dto.examId,
              revision: nextRevision,
              normalisationVersion: normVersion,
              reason: dto.reason,
              publishedAt: effectiveNow.toISOString(),
              candidateCount: ranked.length,
              entries: ranked.map((r) => ({
                applicationId: r.applicationId,
                userId: r.userId,
                rank: r.rank,
                rawMarks: r.rawMarks,
                normalisedMarks: r.normalisedMarks,
                wrongCount: r.wrongCount,
                dob: r.dob,
                previousMarks: prevMap.get(r.applicationId)?.normalisedMarks ?? null,
                previousRank: prevMap.get(r.applicationId)?.rank ?? null,
              })),
            },
          },
          effectiveNow
        );
      }

      return rev;
    });

    logInfo(SERVICE_NAME, traceId, 'Created result revision', {
      examId: dto.examId,
      revision: nextRevision,
      status: revisionRecord.status,
      publishAt: publishAt.toISOString(),
    });

    return { revision: revisionRecord, rankedCount: ranked.length };
  }

  /**
   * Scenario 14 & Invariant 7:
   * Issues a numbered correction revision cleanly after fixing normalisation (no silent overwrite).
   */
  async correctResult(dto: CorrectResultDto, traceId: string) {
    return this.publishResult(
      {
        examId: dto.examId,
        publishAt: dto.publishAt,
        reason: dto.reason,
        allowPendingReviewOverride: true,
      },
      traceId
    );
  }

  /**
   * Ensures any SCHEDULED revisions whose publishAt <= clockNow() transition to PUBLISHED atomically
   * so results go live at the exact announced minute for everyone at once.
   */
  async releaseDueRevisions(examId: string, traceId: string) {
    const effectiveNow = await clockNow();
    const due = await this.db.resultRevision.findMany({
      where: {
        examId,
        status: 'SCHEDULED',
        publishAt: { lte: effectiveNow },
      },
      orderBy: { revision: 'asc' },
    });
    if (due.length === 0) return;

    for (const rev of due) {
      await this.db.$transaction(async (tx) => {
        const updated = await tx.resultRevision.updateMany({
          where: { id: rev.id, status: 'SCHEDULED' },
          data: { status: 'PUBLISHED', publishedAt: effectiveNow },
        });
        if (updated.count === 0) return;

        const entries = await tx.meritEntry.findMany({
          where: { examId, revision: rev.revision },
          orderBy: { rank: 'asc' },
        });

        await writeOutboxEvent(
          tx,
          {
            eventType: rev.revision === 1 ? EventTypes.RESULT_PUBLISHED : EventTypes.RESULT_CORRECTED,
            traceId,
            producer: SERVICE_NAME,
            aggregateId: examId,
            payload: {
              examId,
              revision: rev.revision,
              normalisationVersion: rev.normalisationVersion,
              reason: rev.reason,
              publishedAt: effectiveNow.toISOString(),
              candidateCount: entries.length,
              entries: entries.map((r) => ({
                applicationId: r.applicationId,
                userId: r.userId,
                rank: r.rank,
                rawMarks: r.rawMarks,
                normalisedMarks: r.normalisedMarks,
                wrongCount: r.wrongCount,
                dob: r.dob,
                previousMarks: r.previousMarks,
                previousRank: r.previousRank,
              })),
            },
          },
          effectiveNow
        );
      });
    }
  }

  async getMyResults(userId: string, traceId: string, examId?: string) {
    const effectiveNow = await clockNow();
    const myScores = await this.db.scoreRecord.findMany({
      where: {
        userId,
        ...(examId ? { examId } : {}),
      },
      orderBy: { scoredAt: 'desc' },
    });

    const visibleResults = [];
    for (const score of myScores) {
      await this.releaseDueRevisions(score.examId, traceId);

      const latestPublished = await this.db.resultRevision.findFirst({
        where: {
          examId: score.examId,
          status: 'PUBLISHED',
          publishAt: { lte: effectiveNow },
        },
        orderBy: { revision: 'desc' },
      });

      if (!latestPublished) {
        const scheduled = await this.db.resultRevision.findFirst({
          where: { examId: score.examId },
          orderBy: { revision: 'desc' },
        });
        visibleResults.push({
          examId: score.examId,
          published: false,
          scheduledPublishAt: scheduled?.publishAt || null,
          message: scheduled
            ? `Results embargoed until ${scheduled.publishAt.toISOString()}`
            : 'Results not published yet',
        });
        continue;
      }

      const meritHistory = await this.db.meritEntry.findMany({
        where: {
          examId: score.examId,
          applicationId: score.applicationId,
          revision: { lte: latestPublished.revision },
        },
        include: { resultRevision: true },
        orderBy: { revision: 'desc' },
      });

      const currentMerit = meritHistory[0];
      visibleResults.push({
        examId: score.examId,
        published: true,
        revision: latestPublished.revision,
        publishedAt: latestPublished.publishedAt || latestPublished.publishAt,
        excludedAbsent: score.excludedAbsent,
        rank: currentMerit?.rank ?? null,
        rawMarks: score.rawMarks,
        normalisedMarks: currentMerit?.normalisedMarks ?? score.normalisedMarks,
        provisionalMarks: score.provisionalMarks,
        provisionalKeyVersion: score.provisionalKeyVersion,
        correctCount: score.correctCount,
        wrongCount: score.wrongCount,
        blankCount: score.blankCount,
        droppedCount: score.droppedCount,
        // Invariant 5: full audit lineage from sheet image + key version + normalisation version
        traceability: {
          sheetId: score.sheetId,
          imageKey: score.imageKey,
          keyVersion: score.keyVersion,
          normalisationVersion: score.normalisationVersion,
        },
        questionDelta: score.questionBreakdown,
        revisionHistory: meritHistory.map((m) => ({
          revision: m.revision,
          rank: m.rank,
          rawMarks: m.rawMarks,
          normalisedMarks: m.normalisedMarks,
          previousRank: m.previousRank,
          previousMarks: m.previousMarks,
          reason: m.resultRevision.reason,
          publishedAt: m.resultRevision.publishedAt || m.resultRevision.publishAt,
        })),
      });
    }

    return visibleResults;
  }

  async getExamRevisions(examId: string, requesterRole: string, traceId: string) {
    await this.releaseDueRevisions(examId, traceId);
    const effectiveNow = await clockNow();
    const revisions = await this.db.resultRevision.findMany({
      where: {
        examId,
        ...(requesterRole !== 'ADMIN'
          ? { status: 'PUBLISHED', publishAt: { lte: effectiveNow } }
          : {}),
      },
      include: {
        meritEntries: {
          orderBy: { rank: 'asc' },
          take: 100,
        },
      },
      orderBy: { revision: 'desc' },
    });
    return revisions;
  }
}
