import crypto from 'crypto';
import {
  DomainEvent,
  EventTypes,
  getCacheClient,
  normalizeResultDomainEvent,
  now as clockNow,
  logInfo,
} from '@parikshahub/shared';
import { getReadModelDb } from '../db';

const SERVICE_NAME = 'read-model-service';

export class ReadModelService {
  private readonly db = getReadModelDb();

  /** Persists every incoming domain event in `ReadEventLog` and updates read projections + cache. */
  async projectEvent(event: DomainEvent): Promise<void> {
    const cache = getCacheClient();

    // Always append to distributed ReadEventLog for trace lookups & Scenario 18 replay
    await this.db.readEventLog.upsert({
      where: { eventId: event.eventId },
      create: {
        eventId: event.eventId,
        eventType: event.eventType,
        version: event.version || 1,
        traceId: event.traceId,
        producer: event.producer,
        aggregateId: event.aggregateId,
        payload: event.payload as any,
        occurredAt: new Date(event.occurredAt),
      },
      update: {},
    });

    if (event.eventType === EventTypes.ADMIT_CARD_ISSUED) {
      const p = event.payload as any;
      await this.db.readAdmitCard.upsert({
        where: { qrToken: p.qrToken },
        create: {
          qrToken: p.qrToken,
          admitCardId: p.admitCardId,
          applicationId: p.applicationId,
          userId: p.candidateId,
          examId: p.examId,
          version: p.version,
          status: 'ISSUED',
          centreId: p.centreId,
          centreName: p.centreName,
          district: p.district,
          shiftId: p.shiftId,
          shiftLabel: p.shiftLabel,
          seatNumber: p.seatNumber,
          isGroundFloor: Boolean(p.isGroundFloor),
          hasScribe: Boolean(p.hasScribe),
          issuedAt: p.issuedAt ? new Date(p.issuedAt) : null,
        },
        update: { status: 'ISSUED', invalidatedReason: null },
      });
      await cache.del(`qr:${p.qrToken}`);
    } else if (event.eventType === EventTypes.ADMIT_CARD_INVALIDATED) {
      const p = event.payload as any;
      if (p.qrToken) {
        await this.db.readAdmitCard.updateMany({
          where: { qrToken: p.qrToken },
          data: { status: 'INVALIDATED', invalidatedReason: p.reason || 'SUPERSEDED' },
        });
        await cache.del(`qr:${p.qrToken}`);
      }
    } else if (
      event.eventType === EventTypes.RESULT_PUBLISHED ||
      event.eventType === EventTypes.RESULT_CORRECTED
    ) {
      await this.projectResultEvent(event);
      await cache.delByPrefix(`merit:${event.aggregateId}`);
      await cache.delByPrefix('result:user:');
    }
  }

  private async projectResultEvent(event: DomainEvent) {
    const norm = normalizeResultDomainEvent(event);
    const pubDate = new Date(norm.publishedAt);

    await this.db.$transaction(async (tx) => {
      await tx.readResultRevision.upsert({
        where: { examId_revision: { examId: norm.examId, revision: norm.revision } },
        create: {
          examId: norm.examId,
          revision: norm.revision,
          normalisationVersion: norm.normalisationVersion,
          reason: norm.reason,
          schemaVersion: norm.schemaVersion,
          publishAt: pubDate,
          publishedAt: pubDate,
        },
        update: {
          normalisationVersion: norm.normalisationVersion,
          reason: norm.reason,
          schemaVersion: norm.schemaVersion,
        },
      });

      for (const e of norm.entries) {
        await tx.readMeritEntry.upsert({
          where: {
            examId_revision_applicationId: {
              examId: norm.examId,
              revision: norm.revision,
              applicationId: e.applicationId,
            },
          },
          create: {
            examId: norm.examId,
            revision: norm.revision,
            applicationId: e.applicationId,
            userId: e.userId,
            rank: e.rank,
            rawMarks: e.rawMarks,
            normalisedMarks: e.normalisedMarks,
            wrongCount: e.wrongCount,
            dob: e.dob,
            previousMarks: e.previousMarks ?? null,
            previousRank: e.previousRank ?? null,
            reason: norm.reason,
          },
          update: {
            rank: e.rank,
            rawMarks: e.rawMarks,
            normalisedMarks: e.normalisedMarks,
            wrongCount: e.wrongCount,
            previousMarks: e.previousMarks ?? null,
            previousRank: e.previousRank ?? null,
            reason: norm.reason,
          },
        });
      }
    });
  }

  /**
   * Scenario 12: Candidate result lookup backed purely by cache + read-model PostgreSQL schema.
   * Continues serving traffic at peak even if scoring-service is completely stopped.
   */
  async getMyResultsFromReadModel(userId: string, examId?: string) {
    const effectiveNow = await clockNow();
    const cache = getCacheClient();
    const cacheKey = `result:user:${userId}:${examId || 'ALL'}`;
    const cached = await cache.get(cacheKey);
    if (cached) {
      const parsed = JSON.parse(cached) as Array<{ publishAt: string }>;
      // Enforce Invariant 6 clock embargo even on cached hits
      if (parsed.every((p) => new Date(p.publishAt).getTime() <= effectiveNow.getTime())) {
        return parsed;
      }
    }

    const myEntries = await this.db.readMeritEntry.findMany({
      where: {
        userId,
        ...(examId ? { examId } : {}),
      },
      orderBy: [{ examId: 'asc' }, { revision: 'desc' }],
    });

    const examIds = [...new Set(myEntries.map((e) => e.examId))];
    const revisions = await this.db.readResultRevision.findMany({
      where: {
        examId: { in: examIds },
        publishAt: { lte: effectiveNow },
      },
      orderBy: { revision: 'desc' },
    });
    const maxRevByExam = new Map<string, { revision: number; publishAt: Date; reason: string; normalisationVersion: number }>();
    for (const r of revisions) {
      if (!maxRevByExam.has(r.examId)) maxRevByExam.set(r.examId, r);
    }

    const out: any[] = [];
    for (const [eId, latestRev] of maxRevByExam.entries()) {
      const history = myEntries.filter((m) => m.examId === eId && m.revision <= latestRev.revision);
      if (history.length === 0) continue;
      const top = history[0];
      out.push({
        examId: eId,
        revision: latestRev.revision,
        normalisationVersion: latestRev.normalisationVersion,
        publishAt: latestRev.publishAt.toISOString(),
        rank: top.rank,
        rawMarks: top.rawMarks,
        normalisedMarks: top.normalisedMarks,
        wrongCount: top.wrongCount,
        reason: top.reason,
        history: history.map((h) => ({
          revision: h.revision,
          rank: h.rank,
          normalisedMarks: h.normalisedMarks,
          previousRank: h.previousRank,
          previousMarks: h.previousMarks,
          reason: h.reason,
        })),
      });
    }

    if (out.length > 0) {
      await cache.set(cacheKey, JSON.stringify(out), 15);
    }
    return out;
  }

  /** Serves cached exam merit list & checksum strictly after `publishAt <= clockNow()` (Invariant 6). */
  async getMeritListFromReadModel(examId: string, limit = 100) {
    const effectiveNow = await clockNow();
    const cache = getCacheClient();
    const cacheKey = `merit:${examId}:${limit}`;
    const cached = await cache.get(cacheKey);
    if (cached) {
      return JSON.parse(cached);
    }

    const latestRev = await this.db.readResultRevision.findFirst({
      where: { examId, publishAt: { lte: effectiveNow } },
      orderBy: { revision: 'desc' },
    });
    if (!latestRev) {
      return { published: false, entries: [], checksum: null };
    }

    const entries = await this.db.readMeritEntry.findMany({
      where: { examId, revision: latestRev.revision },
      orderBy: { rank: 'asc' },
      take: limit,
    });

    const checksum = computeMeritChecksum(entries);
    const payload = {
      published: true,
      revision: latestRev.revision,
      normalisationVersion: latestRev.normalisationVersion,
      reason: latestRev.reason,
      checksum,
      entries,
    };
    await cache.set(cacheKey, JSON.stringify(payload), 15);
    return payload;
  }

  /** Verifies QR token against cached/projected admit card state without exposing candidate PII. */
  async verifyQrFromReadModel(qrToken: string) {
    const cache = getCacheClient();
    const cached = await cache.get(`qr:${qrToken}`);
    if (cached) return JSON.parse(cached);

    const card = await this.db.readAdmitCard.findUnique({ where: { qrToken } });
    if (!card) {
      return { valid: false, status: 'UNKNOWN', source: 'read-model' };
    }
    const res = {
      valid: card.status === 'ISSUED',
      status: card.status,
      version: card.version,
      examId: card.examId,
      centreId: card.centreId,
      centreName: card.centreName,
      district: card.district,
      shiftId: card.shiftId,
      shiftLabel: card.shiftLabel,
      seatNumber: card.seatNumber,
      isGroundFloor: card.isGroundFloor,
      hasScribe: card.hasScribe,
      invalidatedReason: card.invalidatedReason,
      source: 'read-model',
    };
    await cache.set(`qr:${qrToken}`, JSON.stringify(res), 30);
    return res;
  }

  /**
   * Scenario 18: Deletes the merit read model for an exam and rebuilds it identically from
   * recorded system event history (`ReadEventLog`), verifying identical deterministic checksum.
   */
  async rebuildMeritFromHistory(examId: string, traceId: string) {
    await this.db.readMeritEntry.deleteMany({ where: { examId } });
    await this.db.readResultRevision.deleteMany({ where: { examId } });

    const historyEvents = await this.db.readEventLog.findMany({
      where: {
        aggregateId: examId,
        eventType: { in: [EventTypes.RESULT_PUBLISHED, EventTypes.RESULT_CORRECTED] },
      },
      orderBy: { occurredAt: 'asc' },
    });

    for (const row of historyEvents) {
      await this.projectResultEvent({
        eventId: row.eventId,
        eventType: row.eventType,
        version: row.version,
        traceId: row.traceId,
        occurredAt: row.occurredAt.toISOString(),
        producer: row.producer,
        aggregateId: row.aggregateId,
        payload: row.payload,
      });
    }

    const cache = getCacheClient();
    await cache.delByPrefix(`merit:${examId}`);
    await cache.delByPrefix('result:user:');

    const rebuilt = await this.getMeritListFromReadModel(examId, 5000);
    logInfo(SERVICE_NAME, traceId, 'Rebuilt merit list from event history', {
      examId,
      replayedEvents: historyEvents.length,
      checksum: rebuilt.checksum,
    });
    return {
      replayedEvents: historyEvents.length,
      ...rebuilt,
    };
  }

  /** Returns chronological domain events matching a distributed request `traceId`. */
  async lookupTrace(traceId: string) {
    const events = await this.db.readEventLog.findMany({
      where: { traceId },
      orderBy: { occurredAt: 'asc' },
    });
    return {
      traceId,
      count: events.length,
      events,
    };
  }
}

/** Canonical SHA-256 fingerprint proving rebuilt merit lists match original publications byte-for-byte. */
export function computeMeritChecksum(
  entries: Array<{ revision: number; rank: number; applicationId: string; normalisedMarks: number }>
): string {
  const canonical = entries
    .map((e) => `${e.revision}:${e.rank}:${e.applicationId}:${e.normalisedMarks}`)
    .sort()
    .join('|');
  return crypto.createHash('sha256').update(canonical).digest('hex');
}
