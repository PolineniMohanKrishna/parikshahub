import crypto from 'crypto';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://postgres@localhost:5432/parikshahub';
process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
process.env.BROKER_LOCK_SECONDS = '1';
process.env.BROKER_NAMESPACE = 'itest_score_';

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startOutboxRelay, closeInfraPool, getInfraPool, resetClock } from '../../packages/shared/src/index';
import { getApplicationsDb } from '../../services/applications/src/db';
import { startApplicationsService } from '../../services/applications/src/app';
import { getAllocationDb } from '../../services/allocation/src/db';
import { startAllocationService } from '../../services/allocation/src/app';
import { getScoringDb } from '../../services/scoring/src/db';
import { startScoringService } from '../../services/scoring/src/app';
import { startScoringWorker } from '../../services/scoring/src/worker';
import { startSimulatorsService } from '../../services/simulators/src/app';
import { startGatewayService } from '../../services/gateway/src/app';

process.env.APPLICATIONS_PORT = '4241';
process.env.ALLOCATION_PORT = '4242';
process.env.SCORING_PORT = '4243';
process.env.SIMULATORS_PORT = '4246';
process.env.GATEWAY_PORT = '4240';
process.env.APPLICATIONS_URL = 'http://localhost:4241';
process.env.ALLOCATION_URL = 'http://localhost:4242';
process.env.SCORING_URL = 'http://localhost:4243';
process.env.SIMULATORS_URL = 'http://localhost:4246';
process.env.GATEWAY_URL = 'http://localhost:4240';

const GW = 'http://localhost:4240';

async function waitUntil(fn: () => Promise<boolean>, timeoutMs = 15000, stepMs = 80) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error('Timed out waiting for condition');
}

function make150Responses(pattern: Array<'A' | 'B' | 'C' | 'D'>, overrides: Record<number, string> = {}) {
  const arr: string[] = [];
  for (let q = 1; q <= 150; q++) {
    arr.push(overrides[q] !== undefined ? overrides[q] : pattern[(q - 1) % pattern.length]);
  }
  return arr;
}

describe('Scanning, Scoring, Objections & Results (Scenarios 7, 8, 9, 10, 11, 14, 15, 16 & Invariants 1, 4, 5, 6, 7)', () => {
  const appDb = getApplicationsDb();
  const allocDb = getAllocationDb();
  const scoringDb = getScoringDb();

  let stopSim: () => Promise<void>;
  let stopApps: () => Promise<void>;
  let stopAlloc: () => Promise<void>;
  let stopScoring: () => Promise<void>;
  let stopGw: () => Promise<void>;
  let stopAppOutbox: () => void;
  let stopScoreOutbox: () => void;
  const extraWorkers: Array<{ stop: () => Promise<void> }> = [];

  const testPrefix = 'score-test';
  const examTitle = 'Scoring Test Exam 2026';

  async function cleanup() {
    await resetClock().catch(() => {});
    const users = await appDb.user.findMany({
      where: { email: { startsWith: testPrefix } },
      select: { id: true },
    });
    const userIds = users.map((u) => u.id);
    if (userIds.length > 0) {
      await appDb.payment.deleteMany({ where: { userId: { in: userIds } } });
      await appDb.application.deleteMany({ where: { userId: { in: userIds } } });
    }
    const exams = await appDb.exam.findMany({ where: { title: examTitle }, select: { id: true } });
    const examIds = exams.map((e) => e.id);
    if (examIds.length > 0) {
      await scoringDb.meritEntry.deleteMany({ where: { examId: { in: examIds } } });
      await scoringDb.resultRevision.deleteMany({ where: { examId: { in: examIds } } });
      await scoringDb.objection.deleteMany({ where: { examId: { in: examIds } } });
      await scoringDb.scoreRecord.deleteMany({ where: { examId: { in: examIds } } });
      await scoringDb.answerSheet.deleteMany({ where: { examId: { in: examIds } } });
      await scoringDb.uploadBatch.deleteMany({ where: { examId: { in: examIds } } });
      await scoringDb.attendanceRecord.deleteMany({ where: { examId: { in: examIds } } });
      await scoringDb.normalisationRun.deleteMany({ where: { examId: { in: examIds } } });
      await scoringDb.answerKey.deleteMany({ where: { examId: { in: examIds } } });
      await scoringDb.scoringAlert.deleteMany({ where: { examId: { in: examIds } } });
      await scoringDb.scoringCandidate.deleteMany({ where: { examId: { in: examIds } } });
      await scoringDb.scoringShift.deleteMany({ where: { examId: { in: examIds } } });
      await getInfraPool()
        .query(`DELETE FROM broker.queue_jobs WHERE payload->>'examId' = ANY($1::text[])`, [examIds])
        .catch(() => {});
    }
    await appDb.exam.deleteMany({ where: { title: examTitle } });
    await appDb.user.deleteMany({ where: { email: { startsWith: testPrefix } } });
    await getInfraPool()
      .query(`DELETE FROM broker.queue_jobs WHERE queue LIKE 'itest_score_%'`)
      .catch(() => {});
    await getInfraPool()
      .query(`DELETE FROM broker.event_deliveries WHERE consumer_group LIKE 'itest_score_%'`)
      .catch(() => {});
  }

  before(async () => {
    await cleanup();
    stopSim = (await startSimulatorsService()).stop;
    stopApps = (await startApplicationsService()).stop;
    stopAlloc = (await startAllocationService()).stop;
    stopScoring = (await startScoringService()).stop;
    stopGw = (await startGatewayService()).stop;
    stopAppOutbox = startOutboxRelay('applications-service', appDb, 60).stop;
    stopScoreOutbox = startOutboxRelay('scoring-service', scoringDb, 60).stop;
  });

  after(async () => {
    for (const w of extraWorkers) {
      await w.stop().catch(() => {});
    }
    stopAppOutbox?.();
    stopScoreOutbox?.();
    await stopGw?.();
    await stopScoring?.();
    await stopAlloc?.();
    await stopApps?.();
    await stopSim?.();
    await cleanup().catch(() => {});
    await scoringDb.$disconnect();
    await allocDb.$disconnect();
    await appDb.$disconnect();
    await closeInfraPool();
  });

  it('handles hub broken/duplicate uploads (7), manual review (8), corrupt sheet isolation (16), absent attendance (15), objection refund (9), rescore crash recovery (10,11), embargo (6), and normalisation correction (14)', async () => {
    const reg = async (email: string, role: string, fullName: string, dob = '2000-01-01') =>
      fetch(`${GW}/api/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password: 'password123', fullName, phone: '9876543210', dob, role }),
      }).then((r) => r.json() as Promise<any>);

    const admin = await reg(`${testPrefix}-admin@pariksha.gov`, 'ADMIN', 'Controller');
    const hub = await reg(`${testPrefix}-hub@pariksha.gov`, 'HUB', 'Hub 01');
    const reviewer = await reg(`${testPrefix}-rev@pariksha.gov`, 'REVIEWER', 'Reviewer 01');
    const expert = await reg(`${testPrefix}-exp@pariksha.gov`, 'SUBJECT_EXPERT', 'Prof Rao');

    const { exam } = await fetch(`${GW}/api/exams`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({ title: examTitle, feeAmount: 500 }),
    }).then((r) => r.json() as Promise<any>);

    const s1 = `${exam.id}-S1`;
    const s2 = `${exam.id}-S2`;

    // Register 6 candidates: 4 healthy (2 per shift), 1 unreadable (index 4), 1 corrupt (index 5) + 1 absent inside healthy set (index 3)
    const cands: Array<{ token: string; userId: string; appId: string; shiftId: string }> = [];
    for (let i = 0; i < 6; i++) {
      const c = await reg(`${testPrefix}-c${i}@example.com`, 'CANDIDATE', `Cand ${i}`, `199${8 - Math.min(i, 5)}-01-01`);
      const appRes = await fetch(`${GW}/api/applications`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${c.token}` },
        body: JSON.stringify({
          examId: exam.id,
          districtPref1: 'D01',
          districtPref2: 'D02',
          districtPref3: 'D03',
          feeWaiver: true,
        }),
      }).then((r) => r.json() as Promise<any>);

      const shiftId = i % 2 === 0 ? s1 : s2;
      await fetch(`${GW}/api/scoring/candidates/sync`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${admin.token}` },
        body: JSON.stringify({
          applicationId: appRes.application.id,
          userId: c.user.id,
          examId: exam.id,
          shiftId,
          fullName: `Cand ${i}`,
          dob: c.user.dob,
        }),
      });
      cands.push({ token: c.token, userId: c.user.id, appId: appRes.application.id, shiftId });
    }

    // 1. Publish Provisional Key v1 across all shifts (all A,B,C,D pattern)
    const key1Res = await fetch(`${GW}/api/scoring/keys`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${expert.token}` },
      body: JSON.stringify({ examId: exam.id, kind: 'PROVISIONAL', shiftIds: [s1, s2] }),
    });
    assert.equal(key1Res.status, 201);

    // 2. Scenario 7, 8, 16: Hub uploads batch of 6 sheets that breaks halfway at 2, resumes, and duplicates!
    // Candidate 0 misses Q1 & Q2 intentionally (answers 'D' instead of 'A','B') so Scenario 10 revised key lifts them.
    const entries = [
      { applicationId: cands[0].appId, shiftId: cands[0].shiftId, responses: make150Responses(['A', 'B', 'C', 'D'], { 1: 'D', 2: 'D', 3: '' }) },
      { applicationId: cands[1].appId, shiftId: cands[1].shiftId, responses: make150Responses(['A', 'B', 'C', 'D'], { 5: 'A' }) },
      { applicationId: cands[2].appId, shiftId: cands[2].shiftId, responses: make150Responses(['A', 'B', 'C', 'D']) },
      { applicationId: cands[3].appId, shiftId: cands[3].shiftId, responses: make150Responses(['A', 'B', 'C', 'D']) }, // Will be marked ABSENT late!
      { applicationId: cands[4].appId, shiftId: cands[4].shiftId, responses: [] }, // unreadable (index 4)
      { applicationId: cands[5].appId, shiftId: cands[5].shiftId, responses: make150Responses(['A', 'B', 'C', 'D']) }, // corrupt (index 5)
    ];

    const breakRes = await fetch(`${GW}/api/sim/scanning-hub/upload-batch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${hub.token}` },
      body: JSON.stringify({
        examId: exam.id,
        hubId: 'HUB-01',
        batchId: 'batch-1',
        entries,
        failAfterCount: 2,
        unreadableIndices: [4],
        corruptIndices: [5],
      }),
    });
    assert.equal(breakRes.status, 503);
    const breakBody = (await breakRes.json()) as any;
    assert.equal(breakBody.resumeFromIndex, 2);

    // Resume from index 2 with duplicate replay switched ON -> zero duplicates (Invariant 4)
    const resumeRes = await fetch(`${GW}/api/sim/scanning-hub/upload-batch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${hub.token}` },
      body: JSON.stringify({
        examId: exam.id,
        hubId: 'HUB-01',
        batchId: 'batch-1',
        entries,
        resumeFromIndex: 2,
        duplicateUpload: true,
        unreadableIndices: [4],
        corruptIndices: [5],
      }),
    });
    assert.equal(resumeRes.status, 202);
    const resumeBody = (await resumeRes.json()) as any;
    assert.equal(resumeBody.ingest.totalReceived, 6);
    assert.equal(resumeBody.duplicateReplay.deduplicatedCount, 4);

    // Start scoring worker to process ingest + v1 scoring
    const w1 = await startScoringWorker({ scoreDelayMs: 10 });
    extraWorkers.push(w1);

    await waitUntil(async () => {
      const scoredCount = await scoringDb.answerSheet.count({ where: { examId: exam.id, status: 'SCORED' } });
      const reviewCount = await scoringDb.answerSheet.count({ where: { examId: exam.id, status: 'NEEDS_REVIEW' } });
      const corruptCount = await scoringDb.answerSheet.count({ where: { examId: exam.id, status: 'CORRUPT' } });
      return scoredCount === 4 && reviewCount === 1 && corruptCount === 1;
    });

    // Scenario 16: Verify CORRUPT_SHEET alert raised without blocking healthy sheets
    const alerts = await fetch(`${GW}/api/scoring/alerts?examId=${exam.id}`, {
      headers: { authorization: `Bearer ${admin.token}` },
    }).then((r) => r.json() as Promise<any>);
    assert.ok(alerts.alerts.some((a: any) => a.type === 'CORRUPT_SHEET'));

    // 3. Scenario 15: Late out-of-order offline attendance arrives marking cand 3 ABSENT (seq 2 first, then stale seq 1 PRESENT)
    await fetch(`${GW}/api/scoring/attendance`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${hub.token}` },
      body: JSON.stringify({
        examId: exam.id,
        records: [{ applicationId: cands[3].appId, centreId: 'CTR-D02-01', shiftId: cands[3].shiftId, status: 'ABSENT', sequenceNo: 2 }],
      }),
    });
    // Out-of-order stale PRESENT packet arrives AFTER -> must NOT override ABSENT!
    await fetch(`${GW}/api/scoring/attendance`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${hub.token}` },
      body: JSON.stringify({
        examId: exam.id,
        records: [{ applicationId: cands[3].appId, centreId: 'CTR-D02-01', shiftId: cands[3].shiftId, status: 'PRESENT', sequenceNo: 1 }],
      }),
    });
    const absSheet = await scoringDb.answerSheet.findUnique({ where: { examId_applicationId: { examId: exam.id, applicationId: cands[3].appId } } });
    assert.equal(absSheet?.status, 'FLAGGED_ABSENT');
    const absScore = await scoringDb.scoreRecord.findUnique({ where: { applicationId: cands[3].appId } });
    assert.equal(absScore?.excludedAbsent, true);

    // 4. Scenario 9: Candidate 0 files ₹100 objection, pays fee, Subject Expert upholds -> once-only refund!
    const objRes = await fetch(`${GW}/api/scoring/objections`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cands[0].token}` },
      body: JSON.stringify({
        examId: exam.id,
        shiftId: s1,
        applicationId: cands[0].appId,
        questionNo: 1,
        reasonText: 'Option D is also valid',
      }),
    }).then((r) => r.json() as Promise<any>);
    assert.equal(objRes.objection.status, 'PENDING_PAYMENT');

    const initPay = await fetch(`${GW}/api/payments/initiate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cands[0].token}` },
      body: JSON.stringify({
        purpose: 'OBJECTION_FEE',
        referenceId: objRes.objection.id,
        amount: 100,
      }),
    }).then((r) => r.json() as Promise<any>);

    await fetch(`${GW}/api/sim/payment-gateway/orders/${initPay.payment.gatewayOrderId}/pay`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });

    await waitUntil(async () => {
      const o = await scoringDb.objection.findUnique({ where: { id: objRes.objection.id } });
      return o?.status === 'OPEN';
    });

    // Expert upholds objection
    const resolveRes = await fetch(`${GW}/api/scoring/objections/${objRes.objection.id}/resolve`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${expert.token}` },
      body: JSON.stringify({ decision: 'UPHELD', expertNote: 'Verified textbook reference, both A and D correct' }),
    }).then((r) => r.json() as Promise<any>);
    assert.equal(resolveRes.objection.status, 'UPHELD');

    await waitUntil(async () => {
      const pay = await appDb.payment.findUnique({ where: { id: initPay.payment.id } });
      return pay?.status === 'REFUNDED';
    });

    // 5. Scenario 10 & 11: Publish FINAL Key v2 (multi-correct Q1: [A,D], Q2: D, drop Q3), kill scoring worker mid-run!
    await w1.stop();
    const wSlow = await startScoringWorker({ scorePrefetch: 1, scoreDelayMs: 90 });
    const wRecovery = await startScoringWorker({ scorePrefetch: 2, scoreDelayMs: 15 });
    extraWorkers.push(wSlow, wRecovery);

    await fetch(`${GW}/api/scoring/keys`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${expert.token}` },
      body: JSON.stringify({
        examId: exam.id,
        kind: 'FINAL',
        shiftIds: [s1, s2],
        questionUpdates: [
          { q: 1, correctOptions: ['A', 'D'], dropped: false },
          { q: 2, correctOptions: ['D'], dropped: false },
          { q: 3, correctOptions: ['C'], dropped: true },
        ],
      }),
    });

    setTimeout(() => {
      void wSlow.stop();
    }, 80);

    await waitUntil(async () => {
      const v2Scores = await scoringDb.scoreRecord.count({
        where: { examId: exam.id, keyVersion: 2, excludedAbsent: false },
      });
      return v2Scores === 3; // cands 0, 1, 2 (cand 3 is absent, cand 4 is review, cand 5 is corrupt)
    });

    // 6. Scenario 8 publish guard: refuses publication while NEEDS_REVIEW sheet remains!
    const blockedPub = await fetch(`${GW}/api/scoring/results/publish`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({ examId: exam.id, reason: 'Try before review' }),
    });
    assert.equal(blockedPub.status, 409);

    // Reviewer resolves NEEDS_REVIEW sheet (cand 4)
    const reviewQueue = await fetch(`${GW}/api/scoring/reviews?examId=${exam.id}`, {
      headers: { authorization: `Bearer ${reviewer.token}` },
    }).then((r) => r.json() as Promise<any>);
    assert.equal(reviewQueue.sheets.length, 1);

    const resolvedRev = await fetch(`${GW}/api/scoring/reviews/${reviewQueue.sheets[0].id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${reviewer.token}` },
      body: JSON.stringify({ responses: make150Responses(['A', 'B', 'C', 'D']) }),
    });
    assert.equal(resolvedRev.status, 200);

    await waitUntil(async () => {
      const s4 = await scoringDb.scoreRecord.findUnique({ where: { applicationId: cands[4].appId } });
      return Boolean(s4 && s4.keyVersion === 2);
    });

    // 7. Invariant 6 & Scenario 14: Schedule Rev 1 publishAt 1 hour ahead (with deliberate faulty Shift 2 offset)
    const nowRes = await fetch(`${GW}/api/clock`).then((r) => r.json() as Promise<any>);
    const futurePublishAt = new Date(new Date(nowRes.now).getTime() + 60 * 60 * 1000).toISOString();

    const pub1 = await fetch(`${GW}/api/scoring/results/publish`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({
        examId: exam.id,
        publishAt: futurePublishAt,
        reason: 'Final Result Release',
        faultyShiftId: s2,
        faultyOffset: 25,
      }),
    });
    assert.equal(pub1.status, 201);

    // Before publishAt, candidate sees NO marks or rank (Invariant 6)
    const preResult = await fetch(`${GW}/api/scoring/results/mine?examId=${exam.id}`, {
      headers: { authorization: `Bearer ${cands[0].token}` },
    }).then((r) => r.json() as Promise<any>);
    assert.equal(preResult.results[0].published, false);
    assert.equal(preResult.results[0].rank, undefined);

    // Advance simulated clock past publishAt -> all candidates see Rev 1 live!
    const advRes = await fetch(`${GW}/api/clock/advance`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({ ms: 65 * 60 * 1000 }),
    });
    assert.equal(advRes.status, 200);

    const liveRev1 = await fetch(`${GW}/api/scoring/results/mine?examId=${exam.id}`, {
      headers: { authorization: `Bearer ${cands[0].token}` },
    }).then((r) => r.json() as Promise<any>);
    assert.equal(liveRev1.results[0].published, true);
    assert.equal(liveRev1.results[0].revision, 1);
    assert.ok(liveRev1.results[0].traceability.imageKey.endsWith('.omr'));
    assert.equal(liveRev1.results[0].traceability.keyVersion, 2);
    assert.ok(liveRev1.results[0].rawMarks > liveRev1.results[0].provisionalMarks);
    assert.ok(Array.isArray(liveRev1.results[0].questionDelta) && liveRev1.results[0].questionDelta.length >= 2);

    // 8. Scenario 14 & Invariant 7: Admin corrects faulty normalisation -> Rev 2 issued with reason & rank/mark diff!
    const corrRes = await fetch(`${GW}/api/scoring/results/correct`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({
        examId: exam.id,
        reason: 'Corrected Shift 2 normalisation offset error',
      }),
    });
    assert.equal(corrRes.status, 201);

    const cand1Rev2 = await fetch(`${GW}/api/scoring/results/mine?examId=${exam.id}`, {
      headers: { authorization: `Bearer ${cands[1].token}` },
    }).then((r) => r.json() as Promise<any>);
    assert.equal(cand1Rev2.results[0].revision, 2);
    assert.equal(cand1Rev2.results[0].revisionHistory.length, 2);
    assert.equal(cand1Rev2.results[0].revisionHistory[0].reason, 'Corrected Shift 2 normalisation offset error');
    assert.ok(cand1Rev2.results[0].revisionHistory[0].previousMarks > cand1Rev2.results[0].normalisedMarks);
  });
});
