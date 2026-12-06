# ParikshaHub — Architecture, Decisions & Verification Report

## 1. Derived Functional & Non-Functional Requirements

From the commission brief, system constraints were formalized into concrete engineering requirements:
- **Intake & Fee Safety (Invariant 1, 10)**: Enforce 3 distinct Saptagiri district preferences (`D01`–`D30`), strict cross-candidate PII/photo isolation (`403` on cross-access), ₹500 fee with waiver option, gateway timeout/duplicate callback tolerance, and once-only `refund:OBJECTION_FEE:<id>` ledgering.
- **Deterministic & Accessible Seat Allocation (Invariant 2, 3)**: Sort deterministically by `(district preference -> ground-floor need -> shift -> application timestamp)` across 3 shifts / 450 centres; zero seat overfill; local reallocation on centre closure without disturbing unaffected seats.
- **Admit Cards & Fraud Verification (Invariant 8)**: Background PDF + signed QR generation (`priority` vs `bulk` lanes), immediate old QR/card invalidation on reallocation or photo replacement.
- **Scoring Integrity & Embargo (Invariant 4, 5, 6, 7)**: Deduplicate chunked OMR uploads (`batchItemHash`), route unreadable scans to manual review, isolate corrupt scans to DLQ without stalling batches, reject absent candidates, score 150 questions (`+1`, `-0.25`, `0`, multi-correct, dropped `+1`), apply exact cross-shift std-dev normalisation (2 d.p.) + `(wrongCount ASC, dob ASC, applicationId ASC)` tie-break, and lock visibility behind `publishAt <= clockNow()`.
- **Notifications & Independent Read Model (Invariant 9)**: Rate-limited SMS dispatch (`100/s`), delayed receipt check + single WhatsApp fallback on silent vendor drops, HMAC-SHA256 webhooks to departments resilient across 24h outages, v1/v2 event coexistence, and CQRS `read_model` availability & rebuildability from immutable `ReadEventLog`.

### Stakeholder Conflicts & Open Questions Resolved
- **Bulk Scoring Throughput vs. Publish Accuracy** *(Scanning Agency vs. Board Chairman)*: Unreadable sheets (`NEEDS_REVIEW`) do not stall scanning/normalisation of readable sheets, **but** `POST /api/scoring/results/publish` blocks (`409 Conflict`) while `NEEDS_REVIEW > 0` unless an explicit audited `allowPendingReviewOverride: true` flag is supplied.
- **Gateway Callback vs. Status Query Disagreement** *(Finance vs. Gateway Facts)*: Neither endpoint is blindly trusted alone; `POST /api/payments/:id/reconcile` queries the gateway order status API, validates against our locked `Payment` row, and allows late `PAID` callbacks to settle `FAILED` orders once-only.
- **SMS Rate Limit & Silent Drops vs. WhatsApp Cost & Delayed Receipts** *(IT Cell)*: Primary dispatch uses cheaper SMS behind rate-limited `q.notify.sms` (`100/s`), then schedules a delayed check on `q.notify.verify` that promotes only silently dropped recipients once to `q.notify.whatsapp` (`@@unique([recipientId, eventType, referenceKey, channel])`).
- **Public QR Verification vs. Cross-Candidate Privacy** *(Exam Controller / Helpdesk vs. Invariant 10)*: Public `GET /api/admit-cards/verify/:qrToken` and `/api/read/qr/:qrToken` return seat/hall validity (`ISSUED` vs `INVALIDATED`) without exposing full PII/photos; photo/application endpoints enforce `403 Forbidden` cross-candidate isolation.

---

## 2. System Architecture & Service Boundaries

```mermaid
flowchart LR
  Web["React 19 UI (:5173)"] --> GW["API Gateway & Clock (:4000)"]
  GW --> Apps["Applications (:4001)"]
  GW --> Alloc["Allocation (:4002)"]
  GW --> Score["Scoring (:4003)"]
  GW --> Notif["Notifications (:4004)"]
  GW --> Read["Read Model (:4005)"]
  GW --> Sim["Simulators (:4006)"]

  Apps -. "Outbox -> Broker" .-> Broker["RabbitMQ / PG Broker"]
  Alloc -. "Outbox -> Broker" .-> Broker
  Score -. "Outbox -> Broker" .-> Broker
  Broker --> Notif
  Broker --> Read
  Apps --> Store["MinIO / S3"]
  Read --> Cache["Redis / Memory Cache"]
```

| Service | Schema | Boundary Rationale & Workers |
|---|---|---|
| **Applications** (`:4001`) | `applications` | Owns PII, auth/JWT, fee ledger, and admit cards (`admit-worker`: `q.admit_card.priority`, `q.admit_card.bulk`) so PII never leaks downstream. |
| **Allocation** (`:4002`) | `allocation` | Isolated compute boundary for seat graph & `allocation-worker` (`q.allocation.run`), triggered solely via domain events. |
| **Scoring** (`:4003`) | `scoring` | Non-PII evaluation boundary (`scoring-worker`: `q.scan.ingest`, `q.score.sheet`) keeping answer keys, OMR sheets, and objections decoupled from candidate accounts. |
| **Notifications** (`:4004`) | `notifications` | Isolates third-party vendor rate limits (`q.notify.sms`, `q.notify.verify`, `q.notify.whatsapp`) and department outage retries (`q.notify.dept`) behind `notifications-worker`. |
| **Read Model** (`:4005`) | `read_model` | Pure CQRS event projector (`#` wildcard) + Redis cache serving results/merit at peak load even when upstream scoring services stop. |
| **Gateway & Simulators** (`:4000`, `:4006`) | `infra` | Shared virtual clock (`infra.system_clock`), trace correlation (`x-trace-id`), and fault-injectable external simulators. |

---

## 3. Core Engineering Flows & State Machines

### Payment Settlement & Idempotent Refunds (Invariant 1)
```mermaid
stateDiagram-v2
  [*] --> INITIATED: "POST /api/payments/initiate"
  INITIATED --> PAID: "Webhook PAID / Reconcile PAID"
  INITIATED --> FAILED: "Webhook FAILED / Gateway Disagreement"
  FAILED --> PAID: "Late success callback reconciles PAID"
  PAID --> REFUNDED: "objection.upheld or duplicate refundKey ledger check"
```
Every refund computes an idempotency key (e.g. `refund:OBJECTION_FEE:<objectionId>`) guarded by a unique database constraint so concurrent retries or duplicate `objection.upheld` events never issue a double refund.

### Scoring Embargo, Read-Model Isolation & Rebuild (Invariants 5, 6, Scenario 12, 18)
```mermaid
sequenceDiagram
  participant Admin
  participant Scoring
  participant Outbox
  participant ReadModel
  participant Candidate

  Admin->>Scoring: POST /api/scoring/results/publish (publishAt = T+1h)
  Scoring->>Scoring: Create SCHEDULED ResultRevision (no event yet or publishAt>clockNow)
  Candidate->>ReadModel: GET /api/read/results/mine
  ReadModel-->>Candidate: Empty / Embargoed (publishAt > clockNow)
  Admin->>Scoring: POST /api/clock/advance (+65m)
  Scoring->>Outbox: Release SCHEDULED -> PUBLISHED + emit RESULT_PUBLISHED
  Outbox->>ReadModel: Project entries + store immutable ReadEventLog
  Note over Scoring: Scoring service goes DOWN (Scenario 12)
  Candidate->>ReadModel: GET /api/read/results/mine
  ReadModel-->>Candidate: 200 OK (served from ReadModel + Cache)
```

---

## 4. Architecture Decision Records & Resolved Tensions

- **ADR-1 — Scoring Throughput vs. Publish Correctness**: Bulk OMR uploads ingest asynchronously (`202 Accepted`) and isolate `CORRUPT` sheets to DLQ immediately, while `POST /api/scoring/results/publish` blocks (`409 Conflict`) while `NEEDS_REVIEW > 0` unless an explicit audited `allowPendingReviewOverride: true` flag is passed.
- **ADR-2 — Localized Centre Closure Reallocation**: `cancelCentreAndReallocate` freezes healthy `existingSeats`, deactivates only the cancelled hall, and emits `allocation.centre_cancelled` + `admit_card.invalidated` + priority `allocation.candidate_reallocated` exclusively for displaced candidates (Scenario 3).
- **ADR-3 — Multi-Channel Fallback Deduplication**: `NotificationDispatch` enforces `@@unique([recipientId, eventType, referenceKey, channel])`; `q.notify.verify` promotes silently dropped SMS once to `q.notify.whatsapp` (Invariant 9, Scenario 13).
- **ADR-4 — Transactional Outbox + Dual-Driver Broker**: Every state transition and `OutboxEvent` commit atomically in PostgreSQL; the broker abstraction swaps transparently between RabbitMQ (`BROKER_DRIVER=amqp` for Docker/cloud) and PostgreSQL `SKIP LOCKED` (`BROKER_DRIVER=pg` for offline CI/dev).

---

## 5. Known Limitations & Scenario Verification Matrix

- **Container Runtime vs. Host Verification**: `docker-compose.yml` wires RabbitMQ, MinIO, and Redis (`amqp`/`s3`/`redis`), whereas automated verification on this authoring host exercised the PostgreSQL/local/in-memory driver stack cleanly.
- **Scale & Token State**: Allocation determinism and overfill invariants (`Inv 2, 3`) ran up to `9,000` candidates in-process and Result Read API load testing ran up to `400` concurrent workers (`1,013 RPS` peak, `0` errors) rather than a 9-lakh live cluster; in-memory JWT `jti` revocation moves trivially to Redis `SET` for multi-pod auth deployments.

### Scenario Pass Matrix (`npm run scenario -- --seed=42 --scenario=all` & `npm run test`)

| # | Scenario | Status | Verified Behavior & Test Evidence |
|---|---|---|---|
| 1 | Payment timeout, duplicate & late callbacks | `PASS` | `payments.test.ts` + `scenario-runner` (`Ord settled once-only`) |
| 2 | 9L-style deterministic allocation & accessibility | `PASS` | `allocation.test.ts` (`9,000` scale + 40 property runs) + `scenario-runner` |
| 3 | Centre cancellation 3 days pre-exam | `PASS` | `allocation-admit-cards.test.ts` + `scenario-runner` (`only displaced moved`) |
| 4 | Admit card worker killed halfway | `PASS` | `allocation-admit-cards.test.ts` + `scenario-runner` (`0 gaps / 0 dupes`) |
| 5 | Photo update jumps ahead of bulk run | `PASS` | `allocation-admit-cards.test.ts` + `scenario-runner` (`priority queue`) |
| 6 | Download storm while running (+ Embargo clock) | `PASS` | `scenario-runner` (`20 parallel OK` + `clockNow()` embargo lock) |
| 7 | Scanning hub broken & duplicate batch uploads | `PASS` | `scoring-objections-results.test.ts` + `scenario-runner` (`batchItemHash` dedup) |
| 8 | Unreadable OMR manual review queue | `PASS` | `scoring-objections-results.test.ts` + `scenario-runner` |
| 9 | Upheld question objections single refund | `PASS` | `scoring-objections-results.test.ts` + `payments.test.ts` + `scenario-runner` |
| 10 | Revised answer key & score change diff | `PASS` | `scoring-objections-results.test.ts` + `scenario-runner` |
| 11 | Scoring worker crash halfway through rescore | `PASS` | `scoring-objections-results.test.ts` + `scenario-runner` (`stale lock reclaim`) |
| 12 | Results served while Scoring service is down | `PASS` | `notifications-readmodel.test.ts` + `scenario-runner` (`HTTP 200` w/ Scoring stopped) |
| 13 | SMS rate limit + 2% silent drop WhatsApp fallback | `PASS` | `notifications-readmodel.test.ts` + `scenario-runner` (`Inv 9`, 0 duplicates) |
| 14 | Normalisation correction + 24h Dept outage | `PASS` | `notifications-readmodel.test.ts` + `scenario-runner` (`503 -> HMAC delivered`) |
| 15 | Late/offline ABSENT attendance vs OMR sheet | `PASS` | `scoring-objections-results.test.ts` + `scenario-runner` (`excluded cleanly`) |
| 16 | Corrupt sheet isolation without blocking batch | `PASS` | `scoring-objections-results.test.ts` + `scenario-runner` (`CORRUPT + DLQ`) |
| 17 | Event schema `v1` and `v2` side-by-side | `PASS` | `versioning.test.ts` + `notifications-readmodel.test.ts` + `scenario-runner` |
| 18 | Merit list deleted & rebuilt from event log | `PASS` | `notifications-readmodel.test.ts` + `scenario-runner` (identical SHA-256 checksum) |

- **Automated Unit, Property & Integration Suites (`npm run test`)**: **16 / 16 PASS** across 11 suites (`0` failed, `0` skipped).

---

## 6. AI Tooling & Verification Log

AI coding assistants were used to accelerate boilerplate and scaffolding, while every correctness invariant, concurrency path, and boundary contract was explicitly verified (and corrected where needed) through automated tests and live failure runs:

| Area | Where AI Assisted | How Output Was Verified & Corrected |
|---|---|---|
| **Domain Logic & Invariants** | Initial scaffolding of deterministic seat allocation and OMR scoring/normalisation functions | Verified via property-based randomized tests (`tests/unit/allocation.test.ts` across 40 randomized runs + 9,000-candidate scale check; `tests/unit/scoring.test.ts` validating `+1 / -0.25 / 0` multi-correct, dropped questions, and tie-breaking). |
| **Messaging, Outbox & Schema Sync** | Drafting Express controllers, Prisma service schemas, and async queue workers | Verified via isolated integration suites (`npm run test`); caught and fixed missing `ContactDirectory` phone sync unless `APPLICATION_SUBMITTED` ran, added `BROKER_NAMESPACE` lock/queue isolation, and ensured `ProcessedEvent` cleanup across repeated runs. |
| **End-to-End Fault Scenarios** | Generating test harnesses and OpenAPI/event catalog drafts | Verified with the seeded 18-scenario runner (`npm run scenario -- --seed=42 --scenario=all`); aligned request/response schemas (`/api/clock/advance` `ms` contract, pending objection payment order, allocation result shape) against live service runs. |
| **Performance Claims & Benchmarks** | Structuring load test script (`tests/load/result-lookup.ts`) and runbook metrics | Never relied on theoretical numbers — ran empirical stepped-concurrency benchmarks (`10` to `400` concurrent workers) and reported the exact measured saturation point (`1,013 RPS` peak, `>250ms p95` at `400` concurrency). |
