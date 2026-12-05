export interface DomainEvent<T = unknown> {
  eventId: string;
  eventType: string;
  version: number;
  traceId: string;
  occurredAt: string;
  producer: string;
  aggregateId: string;
  payload: T;
}

export const QueueNames = {
  ALLOCATION_RUN: 'q.allocation.run',
  ADMIT_CARD_PRIORITY: 'q.admit_card.priority',
  ADMIT_CARD_BULK: 'q.admit_card.bulk',
  SCAN_INGEST: 'q.scan.ingest',
  SCORE_SHEET: 'q.score.sheet',
  NOTIFY_SMS: 'q.notify.sms',
  NOTIFY_VERIFY: 'q.notify.verify',
  NOTIFY_WHATSAPP: 'q.notify.whatsapp',
  NOTIFY_DEPT: 'q.notify.dept',
} as const;

export const EventTypes = {
  APPLICATION_SUBMITTED: 'application.submitted',
  PAYMENT_CONFIRMED: 'payment.confirmed',
  CANDIDATE_PHOTO_UPDATED: 'candidate.photo_updated',
  ALLOCATION_COMPLETED: 'allocation.completed',
  CANDIDATE_ALLOCATED: 'allocation.candidate_assigned',
  CANDIDATE_REALLOCATED: 'allocation.candidate_reallocated',
  CENTRE_CANCELLED: 'allocation.centre_cancelled',
  ADMIT_CARD_ISSUED: 'admit_card.issued',
  ADMIT_CARD_INVALIDATED: 'admit_card.invalidated',
  ATTENDANCE_RECORDED: 'attendance.recorded',
  SCAN_SHEET_INGESTED: 'scan.sheet_ingested',
  SCAN_SHEET_UNREADABLE: 'scan.sheet_unreadable',
  SCAN_SHEET_CORRUPT: 'scan.sheet_corrupt',
  ANSWER_KEY_PUBLISHED: 'answer_key.published',
  NORMALISATION_UPDATED: 'normalisation.updated',
  SHEET_SCORED: 'sheet.scored',
  OBJECTION_FILED: 'objection.filed',
  OBJECTION_UPHELD: 'objection.upheld',
  OBJECTION_REJECTED: 'objection.rejected',
  RESULT_PUBLISHED: 'result.published',
  RESULT_CORRECTED: 'result.corrected',
} as const;

export interface NormalizedResultEntry {
  applicationId: string;
  userId: string;
  rank: number;
  rawMarks: number;
  normalisedMarks: number;
  wrongCount: number;
  dob: string;
  previousMarks?: number | null;
  previousRank?: number | null;
  departmentTags?: string[];
}

export interface NormalizedResultPayload {
  examId: string;
  revision: number;
  normalisationVersion: number;
  reason: string;
  publishedAt: string;
  candidateCount: number;
  schemaVersion: number;
  entries: NormalizedResultEntry[];
}

/**
 * Scenario 17: Upcasts both v1 (flat fields) and v2 (summary block + departmentTags) shapes
 * of `result.published` and `result.corrected` events into a canonical consumer structure so
 * services on older and newer event versions run side by side cleanly.
 */
export function normalizeResultDomainEvent(event: DomainEvent): NormalizedResultPayload {
  const raw = (event.payload || {}) as Record<string, any>;
  const rawEntries: any[] = Array.isArray(raw.entries) ? raw.entries : [];
  const entries: NormalizedResultEntry[] = rawEntries.map((e) => ({
    applicationId: String(e.applicationId),
    userId: String(e.userId),
    rank: Number(e.rank),
    rawMarks: Number(e.rawMarks ?? e.normalisedMarks ?? 0),
    normalisedMarks: Number(e.normalisedMarks ?? e.rawMarks ?? 0),
    wrongCount: Number(e.wrongCount ?? 0),
    dob: String(e.dob || '2000-01-01'),
    previousMarks: e.previousMarks !== undefined ? e.previousMarks : null,
    previousRank: e.previousRank !== undefined ? e.previousRank : null,
    ...(Array.isArray(e.departmentTags) ? { departmentTags: e.departmentTags } : {}),
  }));

  const count =
    raw.summary?.totalRanked !== undefined
      ? Number(raw.summary.totalRanked)
      : Number(raw.candidateCount ?? entries.length);

  return {
    examId: String(raw.examId || event.aggregateId),
    revision: Number(raw.revision || 1),
    normalisationVersion: Number(raw.normalisationVersion || 1),
    reason: String(raw.reason || (event.eventType === EventTypes.RESULT_CORRECTED ? 'Result correction' : 'Result publication')),
    publishedAt: String(raw.publishedAt || event.occurredAt),
    candidateCount: count,
    schemaVersion: event.version || 1,
    entries,
  };
}
