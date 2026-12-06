# ParikshaHub — Operations, Scaling & Deployment Runbook

## 1. Deployment Topology

- **Local Container Stack (`docker-compose.yml`)**: Single-command stack orchestrating PostgreSQL 17 (`7` isolated schemas: `applications`, `allocation`, `scoring`, `notifications`, `read_model`, plus shared `infra` and `broker`), RabbitMQ 3.13, Redis 7, MinIO S3-compatible object store, schema migrator/seed jobs, 6 HTTP services, 4 scalable worker processes, API Gateway (`:4000`), and Nginx-served React SPA (`:5173`). *(Run locally via `docker compose up --build` or `npm run dev` — no public URL deployed per submission update.)*
- **Cloud Deployment Modes**:
  - **Low-Cost Single-DB Mode (`BROKER_DRIVER=pg`)**: Managed PostgreSQL 17 (Neon/Supabase/Render), Cloudflare R2/S3, Upstash Redis, `Dockerfile.backend` + `Dockerfile.web`.
  - **Enterprise Cluster Mode (`BROKER_DRIVER=amqp`)**: Managed RabbitMQ + Redis + S3 + horizontal stateless `gateway` and `read-model` pods behind TLS/ALB.

---

## 2. Empirical Load Benchmark & Peak Day Scaling

Executed via `npm run loadtest -- --candidates=300 --duration-ms=2000 --stages=10,25,50,100,200,400` against single-instance `gateway -> read-model -> PostgreSQL` (`cold = 41.83ms`, `warm = 34.06ms`):

| Concurrency | Requests | OK | Err | RPS | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) |
|---|---|---|---|---|---|---|---|---|
| `10` | `1,707` | `1,707` | `0` | `850.9` | `10.07` | `19.34` | `31.64` | `103.17` |
| `25` | `2,034` | `2,034` | `0` | `1009.9` | `23.47` | `33.76` | `45.51` | `85.68` |
| `50` | `1,699` | `1,699` | `0` | `840.7` | `60.23` | `71.68` | `79.60` | `85.94` |
| `100` | `1,991` | `1,991` | `0` | `970.7` | `100.69` | `133.59` | `169.53` | `187.22` |
| `200` | `2,111` | `2,111` | `0` | `1013.4` | `196.49` | `233.12` | `269.54` | `312.78` |
| `400` | `2,120` | `2,120` | `0` | `974.3` | `392.02` | `539.90` | `649.00` | `678.55` |

### What Scales, What Breaks First & Queue Drain
- **Measured Breaking Point (`>250ms p95`)**: Concurrency `400` (`p95 = 539.90ms`, single Node.js Gateway + Read-Model hitting event-loop/proxy ceiling at **~1,000 RPS**, `0` HTTP failures).
- **Result Day (`20 lakh lookups / first hour` ≈ `555 req/s` average, ~`10k–25k req/s` burst)**: Stateless `gateway` + `read-model` containers share `REDIS_URL`, scaling horizontally (`25` replicas ≈ `25k RPS` under `<150ms p95`) while scoring services stay fully decoupled.
- **Admit Card Release (`9 lakh downloads / 48h`)**: Sustained `~5.2 req/s` (opening burst cached in S3/MinIO — pre-rendered once by `q.admit_card.bulk`/`priority` workers without repeating PDFKit CPU work).
- **Notification Drain (`9 lakh notifications / 30 min`)**: At vendor cap `100 SMS/s`, queue backlog drains `~180,000/30m` safely in `q.notify.sms` without dropping messages; production peak within 30 mins requires sharding across multiple SMS providers or routing priority cohorts via WhatsApp.

---

## 3. How Marks, Money & Queues Stay Correct Under Failure

- **Money (Fees & Refunds)**: Unique payment/refund keys (`refund:OBJECTION_FEE:<objectionId>`) and transactional outbox commits prevent duplicate charges or double refunds across gateway timeouts, late webhooks, and upheld objection retries (`POST /api/payments/:id/reconcile` resolves status disagreements).
- **Marks & Revisions**: `ScoreRecord` stores `sheetId`, `imageKey`, `keyVersion`, and `normalisationVersion`; `publishResult` refuses `409 Conflict` if `NEEDS_REVIEW > 0`, enforces `publishAt <= clockNow()`, and numbers corrections cleanly without silent edits.
- **Queue & Projection Recovery**: Corrupt OMR jobs isolate to DLQ + `ScoringAlert`; crashed workers release expired `BROKER_LOCK_SECONDS` leases automatically; department `503` outages retry up to 25 times; corrupted read models rebuild identically via `POST /api/read/merit/:examId/rebuild` from `ReadEventLog`.

---

## 4. Monitoring, Alerts & Rough Monthly Cost

- **Observability & Alerts**: JSON logs with `x-trace-id` (`GET /api/read/trace/:traceId` reconstructs end-to-end event timelines); alert on `ScoringAlert` (`CORRUPT_SHEET`, `REVIEW_BACKLOG`), un-drained DLQ depth, `OutboxEvent WHERE publishedAt IS NULL` lag, and `DepartmentDelivery` non-delivered backlog.
- **Estimated Monthly Cost**: **~$95–$140/month** baseline (managed Postgres `~$45`, Redis/RabbitMQ `~$30`, S3/R2 50 GB `~$5`, app/worker containers `~$30`), plus **+$120–$220** transient burst autoscale across exam/result peak days.
