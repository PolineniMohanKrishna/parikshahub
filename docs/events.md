# ParikshaHub Event & Queue Catalog

All inter-service integration is asynchronous via transactional outbox persistence -> RabbitMQ (`BROKER_DRIVER=amqp`) or PostgreSQL queue/delivery tables (`BROKER_DRIVER=pg`).

---

## 1. Domain Events (`EventTypes`)

| Event Type | Version | Producer | Consumers | Key Payload & Behaviour |
|---|---|---|---|---|
| `application.submitted` | `1` | `applications-service` | `allocation-service`, `scoring-service`, `notifications-service`, `read-model` | `{ applicationId, userId, examId, fullName, phone, email, districtPref1..3, needsGroundFloor, needsScribe, photoKey, appliedAt }` — populates allocation eligibility & notification `ContactDirectory` |
| `payment.confirmed` | `1` | `applications-service` | `scoring-service`, `read-model` | `{ paymentId, purpose, referenceId, userId, amount }` — unlocks `OBJECTION_FEE` objections from `PENDING_PAYMENT` -> `OPEN` |
| `payment.refunded` | `1` | `applications-service` | `read-model` | `{ paymentId, refundKey, amount, reason }` |
| `candidate.allocated` | `1` | `allocation-service` | `applications-service` | Enqueues admit card PDF/QR generation in `q.admit_card.bulk` |
| `candidate.reallocated` | `1` | `allocation-service` | `applications-service`, `notifications-service`, `read-model` | High-priority regeneration (`q.admit_card.priority`) + SMS/WhatsApp re-notice |
| `admit_card.invalidated` | `1` | `allocation-service` | `applications-service`, `read-model` | Invalidates previous `version` admit cards & QR tokens immediately (Scenario 3, 5) |
| `admit_card.generated` | `1` | `applications-service` | `read-model` | Projects active QR token & PDF key into `ReadAdmitCard` |
| `allocation.completed` | `1` | `allocation-service` | `read-model` | `{ examId, allocatedCount, unallocatedCount, checksum }` |
| `sheet.uploaded` | `1` | `scoring-service` | `read-model` | `{ sheetId, examId, batchId, applicationId }` |
| `sheet.reviewed` | `1` | `scoring-service` | `read-model` | `{ sheetId, reviewerId, examId }` |
| `answer_key.published` | `1` | `scoring-service` | `read-model` | `{ examId, version, kind, shiftCount, shiftIds }` |
| `objection.filed` | `1` | `scoring-service` | `read-model` | `{ objectionId, examId, shiftId, questionNo, candidateId }` |
| `objection.upheld` | `1` | `scoring-service` | `applications-service`, `read-model` | Triggers exactly-once refund on `paymentId` with `refundKey = refund:OBJECTION_FEE:<id>` (Scenario 9) |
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
| `q.admit_card.priority` | `admit-worker` | High-priority lane | Used during last-minute reallocation so displaced candidates get cards ahead of bulk runs |
| `q.admit_card.bulk` | `admit-worker` | Standard lane | Idempotent on `(applicationId, allocationVersion)` |
| `q.allocation.run` | `allocation-worker` | Exclusive worker | Deterministic checksum + transactional seat upserts |
| `q.scan.ingest` | `scoring-worker` | Idempotent sheet unpack | Corrupt files fail permanently into **DLQ** + raise `CORRUPT_SHEET` `ScoringAlert` (Scenario 16) |
| `q.score.sheet` | `scoring-worker` | Lease lock + stale-lock reclaim | Retries cleanly on worker crash (`BROKER_LOCK_SECONDS`, Scenario 11) |
| `q.notify.sms` | `notifications-worker` | `prefetch: 10`, rate-limit backoff | Retries HTTP `429` cleanly (`maxAttempts: 12`), schedules async verify on `q.notify.verify` |
| `q.notify.verify` | `notifications-worker` | Delayed receipt verification | Detects silent vendor drops -> promotes idempotently to `q.notify.whatsapp` (Scenario 13) |
| `q.notify.whatsapp` | `notifications-worker` | High-priority fallback | Async delivery receipts via `/notifications/whatsapp/receipt` |
| `q.notify.dept` | `notifications-worker` | `maxAttempts: 25` | Signs payload with `X-Pariksha-Signature: sha256=<hmac>`; survives 24h `503` dept outages without loss (Scenario 14) |

---

## 3. How Recruiting Departments Verify Webhooks (Scenario 14)

Every department delivery from `notifications-worker` includes:
- `X-Pariksha-Event`: event type (`result.published` or `result.corrected`)
- `X-Pariksha-Timestamp`: ISO-8601 send timestamp (reject requests older than tolerance window against replay)
- `X-Pariksha-Signature`: `sha256=<hex>` computed using HMAC-SHA256 over `${timestamp}.${JSON.stringify(payload)}` with the department's shared `hmacSecret`

### Example Partner Verification (Node.js / TypeScript)
```ts
import crypto from 'crypto';

export function verifyParikshaWebhook(
  payload: unknown,
  timestampHeader: string,
  signatureHeader: string,
  secret: string
): boolean {
  const expected =
    'sha256=' +
    crypto
      .createHmac('sha256', secret)
      .update(`${timestampHeader}.${JSON.stringify(payload)}`)
      .digest('hex');

  const a = Buffer.from(expected);
  const b = Buffer.from(signatureHeader);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
```

