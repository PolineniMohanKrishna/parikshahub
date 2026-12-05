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
