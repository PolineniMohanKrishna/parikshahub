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
  OBJECTION_UPHELD: 'objection.upheld',
} as const;
