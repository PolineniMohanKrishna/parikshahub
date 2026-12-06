# ParikshaHub — Resilient State Examination & Recruitment Platform

ParikshaHub is a full-stack distributed examination platform built for the **Saptagiri State Public Recruitment Commission**. It handles candidate registration, fault-tolerant fee collection & refunds, deterministic 9,000+ candidate seat allocation, tamper-evident PDF/QR admit cards, OMR sheet scanning with broken-batch recovery & DLQ isolation, cross-shift scoring normalisation, question objections, embargoed results, multi-channel SMS/WhatsApp/department delivery, and an independent CQRS Read Model.

---

## Architecture Overview

```mermaid
flowchart LR
  Web["React 19 Role Workspaces (Vite / Nginx :5173)"] --> GW["API Gateway & Time Clock (:4000)"]
  GW --> Apps["Applications & Payments (:4001)"]
  GW --> Alloc["Allocation Service (:4002)"]
  GW --> Score["Scoring & Objections (:4003)"]
  GW --> Notif["Notifications Service (:4004)"]
  GW --> Read["CQRS Read Model (:4005)"]
  GW --> Sim["External Simulators (:4006)"]

  Apps --> PG[("PostgreSQL 17 (Schema per Service)")]
  Alloc --> PG
  Score --> PG
  Notif --> PG
  Read --> PG

  Apps -. "Outbox + Broker" .-> Broker["RabbitMQ / PG Broker"]
  Alloc -. "Outbox + Broker" .-> Broker
  Score -. "Outbox + Broker" .-> Broker
  Broker --> Notif
  Broker --> Read
  Apps --> Store["MinIO / S3 / Local ObjectStore"]
  Read --> Cache["Redis / Memory Cache"]
```

Deep dives:
- [Architecture, Bounded Contexts & Trade-offs](docs/solution.md)
- [OpenAPI 3.1 Specification](docs/openapi.yaml)
- [Domain Events, Queues & Schema Versioning Catalog](docs/events.md)
- [Operations, Load Benchmarks & Public Deployment Guide](docs/operations.md)

---

## Quick Start

### Option 1: One-Command Full Stack (Docker Compose)
Starts PostgreSQL 17, RabbitMQ 3.13, Redis 7, MinIO, schema migrations, seed data, 6 backend HTTP services, 4 background workers, API gateway, and Nginx-served React frontend:

```bash
docker compose up --build
```

- Web Portal: `http://localhost:5173`
- API Gateway: `http://localhost:4000/health`
- RabbitMQ UI: `http://localhost:15672` (`guest` / `guest`)
- MinIO Console: `http://localhost:9001` (`minioadmin` / `minioadmin`)

### Option 2: Local Development (PostgreSQL Required)
1. Ensure PostgreSQL 17 is running locally and copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
   Set a strong `JWT_SECRET` (e.g., `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`).
2. Install dependencies, run Prisma generate + migrations across all 5 service schemas, and seed sample exam data:
   ```bash
   npm install
   npm run db:generate
   npm run db:migrate
   npm run seed
   ```
3. Boot all services, workers, gateway, and frontend together:
   ```bash
   npm run dev
   ```
   (And run `npm run dev:web` if starting frontend separately on port `5173`.)

---

## Scaling & Resilience Operations (Docker)

Run extra worker replicas or stop/kill any component while queues continue draining safely:

```bash
# Scale workers independently
docker compose up -d --scale admit-worker=3 --scale scoring-worker=3 --scale notifications-worker=2

# Kill a single worker mid-flight to verify lease-lock reclaim & outbox durability
docker compose kill scoring-worker
docker compose start scoring-worker

# Simulate Scoring Service outage while Read Model stays healthy
docker compose stop scoring
```

---

## Demo Logins & Submission Links

Seeded by `scripts/seed.ts` (all use password `Password123!`):

| Role | Email | Notes |
|---|---|---|
| `CANDIDATE` | `candidate@pariksha.gov` / `candidate2@pariksha.gov` | Applications, fee payments, photo updates, PDF/QR admit cards, objections, results, notifications |
| `ADMIN` | `admin@pariksha.gov` | Exams, centres, shifts, allocation runs, centre cancellation, embargo/clock, results publish/correct, merit rebuild & trace lookup |
| `HUB` | `hub01@pariksha.gov` | District OMR batch uploads, attendance submission, scanning alerts |
| `REVIEWER` | `reviewer@pariksha.gov` | Manual verification queue for unreadable OMR sheets |
| `SUBJECT_EXPERT` | `expert@pariksha.gov` | Provisional & final answer keys, question objection review |
| `DEPARTMENT` | `dept.pwd@pariksha.gov` | Department result inbox, HMAC webhook verification & simulated 503 outage toggle |

- **Live Deployment URL**: Not deployed (run locally via `docker compose up --build` or `npm run dev` per submission update)
- **Walkthrough Video (<=3 mins)**: `<add-video-link-after-recording>` (Loom or Google Drive with view access)

---

## Verification & Benchmarks

| Check | Command | Scope |
|---|---|---|
| TypeScript check | `npm run build` | All shared packages, 6 services, 4 workers, scripts, tests |
| Frontend bundle | `npm run build:web` | React 19 Vite + TypeScript strict build |
| Unit + Integration tests | `npm run test` | 16 tests across 11 suites (auth, allocation 9k + property tests, scoring/norm + property tests, payments, OMR/objections, notifications/read-model) |
| Seeded Scenario Runner | `npm run scenario -- --seed=42 --scenario=all` | Runs all 18 failure scenarios & 10 invariants end-to-end deterministically from seed |
| Result Lookup Load Test | `npm run loadtest` | Stepped concurrency load benchmark against `/api/read/results/mine` & `/api/read/merit/:examId` |

---

## Scenario & Invariant Coverage Matrix

| # | Scenario | Core Mechanism | Verified In |
|---|---|---|---|
| 1 | Payment gateway timeout, duplicate & late callback | DB unique gateway keys + idempotent state transitions + outbox | `tests/integration/payments.test.ts`, `scenario-runner` |
| 2 | 9,000-candidate deterministic seat allocation & accessibility | Sorted `(district -> groundFloor -> shift -> seat)` fill + SHA-256 checksum | `tests/unit/allocation.test.ts`, `scenario-runner` |
| 3 | Last-minute centre closure before exam | Reallocates only displaced candidates, bumps card version, invalidates old cards | `tests/integration/allocation-admit-cards.test.ts`, `scenario-runner` |
| 4 | Admit card worker crash halfway (9L background run) | Lease-locked `q.admit_card.bulk` / unique `(applicationId, version)` zero-gap recovery | `tests/integration/allocation-admit-cards.test.ts`, `scenario-runner` |
| 5 | Photo update after card issuance | Isolated priority queue `q.admit_card.priority` jumps ahead of bulk; old QR invalidated | `tests/integration/allocation-admit-cards.test.ts`, `scenario-runner` |
| 6 | Peak download storm while generation runs (+ Embargo/QR checks) | Status & cached ObjectStore PDF serving (`0` drops) + `clockNow()` embargo guard | `tests/integration/allocation-admit-cards.test.ts`, `scenario-runner` |
| 7 | Scanning hub mid-batch drop & duplicate retries | `batchId + applicationId` `batchItemHash` deduplication | `tests/integration/scoring-objections-results.test.ts` |
| 8 | Unreadable OMR sheet manual resolution | `NEEDS_REVIEW` queue + human reviewer resolution workflow | `tests/integration/scoring-objections-results.test.ts` |
| 9 | Upheld question objection once-only refund | `refundKey = refund:OBJECTION_FEE:<id>` idempotent ledger | `tests/integration/scoring-objections-results.test.ts`, `payments.test.ts` |
| 10 | Revised key answer/drop rescore + explanation diff | Versioned keys (`v1 -> v2`), cross-shift rescore & per-candidate change breakdown | `tests/integration/scoring-objections-results.test.ts`, `scenario-runner` |
| 11 | Scoring worker crash halfway through rescore | Lease lock reclaim (`BROKER_LOCK_SECONDS`) + deterministic normalisation (`Inv 5, 7`) | `tests/integration/scoring-objections-results.test.ts`, `scenario-runner` |
| 12 | Read availability while Scoring service is down | Dedicated CQRS `read_model` schema + cache surviving Scoring outage | `tests/integration/notifications-readmodel.test.ts`, `scenario-runner` |
| 13 | SMS 100/s rate limit + 2% silent drop fallback | `q.notify.sms` back-pressure + delayed receipt check -> single `WHATSAPP` fallback | `tests/integration/notifications-readmodel.test.ts`, `scenario-runner` |
| 14 | Normalisation correction & 24h department webhook outage | Revision diff history + 25-attempt retryable `q.notify.dept` + HMAC-SHA256 webhook | `tests/integration/notifications-readmodel.test.ts` |
| 15 | Absent candidate attendance conflict | `ABSENT` attendance guard rejects OMR scoring | `tests/integration/scoring-objections-results.test.ts` |
| 16 | Corrupt OMR file isolation | Isolated to `CORRUPT` + `ScoringAlert` + broker DLQ without stalling healthy sheets | `tests/integration/scoring-objections-results.test.ts` |
| 17 | Coexisting v1 and v2 result events | `normalizeResultDomainEvent()` side-by-side event upcaster | `tests/unit/versioning.test.ts`, `notifications-readmodel.test.ts` |
| 18 | Read-model corruption recovery & rebuild | `POST /api/read/merit/:examId/rebuild` replays immutable `ReadEventLog` -> identical checksum | `tests/integration/notifications-readmodel.test.ts`, `scenario-runner` |

All **10 System Invariants** (Financial Idempotency, Zero Overfill, Accessibility Honoring, Exactly-Once Scoring, Full Score Audit Lineage, Embargo Integrity, Cross-Shift Key/Norm Consistency, Admit Card Singularity, Zero Duplicate Channel Notifications, and Strict Cross-Candidate PII Isolation) are verified in the unit, property, and integration test suites.
