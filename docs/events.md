# ParikshaHub Event & Queue Catalog

All inter-service integration is asynchronous via transactional outbox persistence -> RabbitMQ (`BROKER_DRIVER=amqp`) or PostgreSQL queue/delivery tables (`BROKER_DRIVER=pg`).

---

## 1. Domain Events (`EventTypes`)

Every event carries envelope `{ eventId, eventType, version, traceId, occurredAt, producer, aggregateId, payload }`. In addition to domain subscribers below, `read-model` logs all domain events (`#`) into immutable `ReadEventLog` for trace correlation and deterministic merit rebuilds.

| Event Type | Version | Producer | Consumers | Key Payload & Behaviour |
|---|---|---|---|---|
| `application.submitted` | `1` | `applications-service` | `allocation-service`, `scoring-service`, `notifications-service`, `read-model` | `{ applicationId, userId, examId, fullName, phone, email, districtPref1..3, needsGroundFloor, needsScribe, photoKey, appliedAt }` — populates allocation eligibility & notification `ContactDirectory` |
| `payment.confirmed` | `1` | `applications-service` | `scoring-service`, `read-model` | `{ paymentId, purpose, referenceId, userId, amount }` — unlocks `OBJECTION_FEE` objections from `PENDING_PAYMENT` -> `OPEN` |
| `candidate.photo_updated` | `1` | `applications-service` | `allocation-service`, `read-model` | `{ applicationId, userId, examId, photoKey, photoVersion }` — triggers priority admit card reissue & invalidates old QR |
| `admit_card.issued` | `1` | `applications-service` | `read-model` | `{ admitCardId, examId, userId, applicationId, version, qrToken, pdfKey }` — projects active card & QR verification status into `ReadAdmitCard` |
| `admit_card.invalidated` | `1` | `applications-service` | `notifications-service`, `read-model` | `{ admitCardId, examId, userId, applicationId, version, reason }` — invalidates previous `version` admit cards & QR tokens immediately (Scenario 3, 5) |
| `allocation.candidate_assigned` | `1` | `allocation-service` | `applications-service`, `scoring-service`, `read-model` | `{ examId, applicationId, userId, centreId, shiftId, seatNumber, allocationVersion }` — enqueues admit card PDF/QR generation in `q.admit_card.bulk` |
| `allocation.candidate_reallocated` | `1` | `allocation-service` | `applications-service`, `scoring-service`, `notifications-service`, `read-model` | `{ examId, applicationId, userId, centreId, shiftId, seatNumber, allocationVersion }` — high-priority card regeneration (`q.admit_card.priority`) + SMS/WhatsApp re-notice |
| `allocation.centre_cancelled` | `1` | `allocation-service` | `read-model` | `{ examId, centreId, displacedCount }` — audit trail for localized hall closure (Scenario 3) |
| `allocation.completed` | `1` | `allocation-service` | `read-model` | `{ examId, allocatedCount, unallocatedCount, checksum }` |
| `attendance.recorded` | `1` | `scoring-service` | `read-model` | `{ examId, shiftId, applicationId, status }` — marks `ABSENT` candidates so OMR sheets cannot be scored (Scenario 15) |
| `scan.sheet_ingested` | `1` | `scoring-service` | `read-model` | `{ sheetId, examId, batchId, applicationId }` |
| `scan.sheet_unreadable` | `1` | `scoring-service` | `read-model` | `{ sheetId, examId, batchId, applicationId }` — queued in `NEEDS_REVIEW` for manual reviewer |
| `scan.sheet_corrupt` | `1` | `scoring-service` | `read-model` | `{ sheetId, examId, batchId, applicationId, reason }` — isolated to `CORRUPT` + `ScoringAlert` + DLQ (Scenario 16) |
| `answer_key.published` | `1` | `scoring-service` | `read-model` | `{ examId, version, kind, shiftCount, shiftIds }` |
| `normalisation.updated` | `1` | `scoring-service` | `read-model` | `{ examId, keyVersion, normalisationVersion, scoredCount }` — tracks cross-shift norm computation lineage |
| `sheet.scored` | `1` | `scoring-service` | `read-model` | `{ examId, sheetId, applicationId, keyVersion, rawMarks, wrongCount }` |
| `objection.filed` | `1` | `scoring-service` | `read-model` | `{ objectionId, examId, shiftId, questionNo, candidateId }` |
| `objection.upheld` | `1` | `scoring-service` | `applications-service`, `read-model` | Triggers once-only refund on `paymentId` with `refundKey = refund:OBJECTION_FEE:<id>` (Scenario 9) |
| `objection.rejected` | `1` | `scoring-service` | `read-model` | Audit log only (fee forfeited) |
| `result.published` | `1` or `2` | `scoring-service` | `notifications-service`, `read-model` | Publishes ranked merit entries + `publishAt` embargo timestamp |
| `result.corrected` | `1` or `2` | `scoring-service` | `notifications-service`, `read-model` | Revision bump + previous rank/marks diff + department HMAC webhook |

### Event Schema Evolution (`v1` -> `v2`)
Handled symmetrically by `normalizeResultDomainEvent(event)` in `packages/shared/src/events.ts`:
- **`v1`**: Flat `candidateCount`, entries with `{ applicationId, userId, rank, normalisedMarks }` (defaults `rawMarks = normalisedMarks`, `wrongCount = 0`, `dob = '2000-01-01'`).
- **`v2`**: Nested `summary.totalRanked`, structured revision diffs (`previousMarks`, `previousRank`), and optional `departmentTags: string[]`. Both versions coexist seamlessly in `ReadEventLog` so merit rebuilds (`Scenario 18`) replay mixed histories deterministically.

---

## 2. Background Job Queues (`QueueNames`)

| Queue | Worker | Concurrency / Lease | Retry & Dead-Letter Policy |
|---|---|---|---|
| `q.admit_card.priority` | `admit-worker` | `prefetch: 5`, high-priority lane | Used during centre cancellation / photo updates so urgent reissues jump ahead of bulk runs |
| `q.admit_card.bulk` | `admit-worker` | `prefetch: 2`, yields when priority > 0 | Standard bulk generation lane; idempotent on `(applicationId, allocationVersion)` |
| `q.allocation.run` | `allocation-worker` | `prefetch: 1` (exclusive) | Deterministic checksum + transactional seat upserts |
| `q.scan.ingest` | `scoring-worker` | `prefetch: 5`, idempotent unpack | Corrupt files throw `PermanentJobError` straight into **DLQ** + raise `CORRUPT_SHEET` `ScoringAlert` (Scenario 16) |
| `q.score.sheet` | `scoring-worker` | `prefetch: 5`, lease lock reclaim | Retries cleanly on worker crash (`BROKER_LOCK_SECONDS`, Scenario 11) |
| `q.notify.sms` | `notifications-worker` | `prefetch: 10`, rate-limit backoff | Retries HTTP `429` cleanly (`maxAttempts: 12`), schedules delayed verify on `q.notify.verify` |
| `q.notify.verify` | `notifications-worker` | `prefetch: 10`, delayed verification | Detects silent vendor drops -> promotes idempotently once to `q.notify.whatsapp` (Scenario 13) |
| `q.notify.whatsapp` | `notifications-worker` | `prefetch: 5`, fallback lane | Async delivery receipts via `/api/notifications/whatsapp/receipt` |
| `q.notify.dept` | `notifications-worker` | `prefetch: 5`, `maxAttempts: 25` | Signs payload with `x-parikshahub-signature` HMAC hex; survives 24h `503` dept outages without loss (Scenario 14) |

---

## 3. How Recruiting Departments Verify Webhooks (Scenario 14)

Every department delivery from `notifications-worker` sends JSON `{ eventId, eventType, examId, revision, ... }` with:
- `x-parikshahub-timestamp`: Unix epoch seconds string (`Math.floor(effectiveNow.getTime() / 1000)`) used for replay checks
- `x-parikshahub-signature`: Lowercase hex HMAC-SHA256 digest of `${timestamp}.${rawBody}` using the department's shared `hmacSecret`

### Example Partner Verification (Node.js / TypeScript)
```ts
import crypto from 'crypto';

export function verifyParikshaWebhook(
  rawBody: string,
  timestampHeader: string,
  signatureHeader: string,
  secret: string
): boolean {
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${timestampHeader}.${rawBody}`)
    .digest('hex');

  const a = Buffer.from(expected);
  const b = Buffer.from(signatureHeader);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
```

