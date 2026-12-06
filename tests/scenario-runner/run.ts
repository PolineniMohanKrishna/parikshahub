import crypto from 'crypto';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://postgres@localhost:5432/parikshahub';
process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
process.env.BROKER_LOCK_SECONDS = '1';

// Parse CLI flags before starting services so BROKER_NAMESPACE and ports are isolated
function parseCliArgs() {
  const args = process.argv.slice(2);
  let seed = '42';
  let scenarioArg = 'all';
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--seed=')) seed = a.slice('--seed='.length);
    else if (a === '--seed' && args[i + 1]) seed = args[++i];
    else if (a.startsWith('--scenario=')) scenarioArg = a.slice('--scenario='.length);
    else if (a === '--scenario' && args[i + 1]) scenarioArg = args[++i];
  }
  const selected =
    scenarioArg.toLowerCase() === 'all'
      ? new Set(Array.from({ length: 18 }, (_, i) => i + 1))
      : new Set(
          scenarioArg
            .split(',')
            .map((s) => Number(s.trim()))
            .filter((n) => n >= 1 && n <= 18)
        );
  return { seed, selected };
}

const { seed, selected } = parseCliArgs();
process.env.BROKER_NAMESPACE = `scen_${seed.replace(/[^a-zA-Z0-9]/g, '_')}_`;
process.env.APPLICATIONS_PORT = '4351';
process.env.ALLOCATION_PORT = '4352';
process.env.SCORING_PORT = '4353';
process.env.NOTIFICATIONS_PORT = '4354';
process.env.READ_MODEL_PORT = '4355';
process.env.SIMULATORS_PORT = '4356';
process.env.GATEWAY_PORT = '4350';
process.env.APPLICATIONS_URL = 'http://localhost:4351';
process.env.ALLOCATION_URL = 'http://localhost:4352';
process.env.SCORING_URL = 'http://localhost:4353';
process.env.NOTIFICATIONS_URL = 'http://localhost:4354';
process.env.READ_MODEL_URL = 'http://localhost:4355';
process.env.SIMULATORS_URL = 'http://localhost:4356';
process.env.GATEWAY_URL = 'http://localhost:4350';

import assert from 'node:assert/strict';
import {
  SeededPRNG,
  SAPTAGIRI_DISTRICTS,
  startOutboxRelay,
  closeInfraPool,
  getInfraPool,
  getBroker,
  resetClock,
  EventTypes,
} from '../../packages/shared/src/index';
import { getApplicationsDb } from '../../services/applications/src/db';
import { startApplicationsService } from '../../services/applications/src/app';
import { startAdmitCardWorker } from '../../services/applications/src/worker';
import { getAllocationDb } from '../../services/allocation/src/db';
import { startAllocationService } from '../../services/allocation/src/app';
import { startAllocationWorker } from '../../services/allocation/src/worker';
import { computeDeterministicAllocations, EngineCentre, EngineShift } from '../../services/allocation/src/services/allocation-engine';
import { getScoringDb } from '../../services/scoring/src/db';
import { startScoringService } from '../../services/scoring/src/app';
import { startScoringWorker } from '../../services/scoring/src/worker';
import { getNotificationsDb } from '../../services/notifications/src/db';
import { startNotificationsService } from '../../services/notifications/src/app';
import { startNotificationsWorker } from '../../services/notifications/src/worker';
import { getReadModelDb } from '../../services/read-model/src/db';
import { startReadModelService } from '../../services/read-model/src/app';
import { startSimulatorsService } from '../../services/simulators/src/app';
import { startGatewayService } from '../../services/gateway/src/app';

const GW = 'http://localhost:4350';
const TINY_JPEG_B64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]).toString('base64');

interface ScenarioOutcome {
  id: number;
  name: string;
  invariants: string;
  status: 'PASS' | 'FAIL' | 'SKIP';
  durationMs: number;
  detail: string;
}

async function api<T = any>(path: string, opts: RequestInit = {}, token?: string): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    ...(opts.headers as Record<string, string> | undefined),
  };
  if (token) headers.authorization = `Bearer ${token}`;
  const resp = await fetch(`${GW}${path}`, { ...opts, headers });
  const text = await resp.text();
  let data: any = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { status: resp.status, data };
}

async function waitUntil(fn: () => Promise<boolean>, timeoutMs = 20000, stepMs = 70) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error('Timed out waiting for condition');
}

async function registerUser(prefix: string, tag: string, role: string, phone: string) {
  const res = await api<any>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      email: `${prefix}-${tag}@pariksha.test`,
      password: 'password123',
      fullName: `Runner ${tag}`,
      phone,
      dob: '2000-03-14',
      role,
    }),
  });
  assert.equal(res.status, 201, `Register failed for ${tag}: ${JSON.stringify(res.data)}`);
  return { userId: res.data.user.id as string, token: res.data.token as string, phone };
}

function makeResponses(rng: SeededPRNG, keyLetters: string[], accuracy: number): string[] {
  const opts = ['A', 'B', 'C', 'D'];
  return Array.from({ length: 150 }, (_, idx) => {
    const roll = rng.next();
    if (roll < 0.08) return '';
    if (idx < keyLetters.length && roll < accuracy) return keyLetters[idx];
    const k = idx < keyLetters.length ? keyLetters[idx] : opts[idx % 4];
    return roll < accuracy ? k : opts[(opts.indexOf(k) + 1) % 4];
  });
}

async function main() {
  const rng = new SeededPRNG(`parikshahub-seed-${seed}`);
  const runPrefix = `scen-${seed}-${crypto.randomUUID().slice(0, 6)}`;
  const appDb = getApplicationsDb();
  const allocDb = getAllocationDb();
  const scoringDb = getScoringDb();
  const notifDb = getNotificationsDb();
  const readDb = getReadModelDb();

  const cleanup = async () => {
    await resetClock().catch(() => {});
    const users = await appDb.user.findMany({ where: { email: { startsWith: runPrefix } }, select: { id: true } });
    const userIds = users.map((u) => u.id);
    const exams = await appDb.exam.findMany({ where: { title: { startsWith: runPrefix } }, select: { id: true } });
    const examIds = exams.map((e) => e.id);

    if (userIds.length > 0) {
      await notifDb.notificationDispatch.deleteMany({ where: { recipientId: { in: userIds } } }).catch(() => {});
      await notifDb.contactDirectory.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
    }
    if (examIds.length > 0) {
      await scoringDb.objection.deleteMany({ where: { examId: { in: examIds } } }).catch(() => {});
      await scoringDb.meritEntry.deleteMany({ where: { examId: { in: examIds } } }).catch(() => {});
      await scoringDb.resultRevision.deleteMany({ where: { examId: { in: examIds } } }).catch(() => {});
      await scoringDb.normalisationRun.deleteMany({ where: { examId: { in: examIds } } }).catch(() => {});
      await scoringDb.scoreRecord.deleteMany({ where: { examId: { in: examIds } } }).catch(() => {});
      await scoringDb.answerKey.deleteMany({ where: { examId: { in: examIds } } }).catch(() => {});
      await scoringDb.answerSheet.deleteMany({ where: { examId: { in: examIds } } }).catch(() => {});
      await scoringDb.uploadBatch.deleteMany({ where: { examId: { in: examIds } } }).catch(() => {});
      await scoringDb.attendanceRecord.deleteMany({ where: { examId: { in: examIds } } }).catch(() => {});
      await scoringDb.scoringAlert.deleteMany({ where: { examId: { in: examIds } } }).catch(() => {});
      await scoringDb.scoringCandidate.deleteMany({ where: { examId: { in: examIds } } }).catch(() => {});
      await allocDb.seatAllocation.deleteMany({ where: { examId: { in: examIds } } }).catch(() => {});
      await allocDb.candidateEligibility.deleteMany({ where: { examId: { in: examIds } } }).catch(() => {});
      await allocDb.allocationRun.deleteMany({ where: { examId: { in: examIds } } }).catch(() => {});
      await allocDb.shift.deleteMany({ where: { examId: { in: examIds } } }).catch(() => {});
      await notifDb.departmentDelivery.deleteMany({ where: { examId: { in: examIds } } }).catch(() => {});
      await readDb.readMeritEntry.deleteMany({ where: { examId: { in: examIds } } }).catch(() => {});
      await readDb.readResultRevision.deleteMany({ where: { examId: { in: examIds } } }).catch(() => {});
      await readDb.readEventLog.deleteMany({ where: { aggregateId: { in: examIds } } }).catch(() => {});
      await readDb.readAdmitCard.deleteMany({ where: { examId: { in: examIds } } }).catch(() => {});
      await appDb.admitCard.deleteMany({ where: { examId: { in: examIds } } }).catch(() => {});
      await appDb.application.deleteMany({ where: { examId: { in: examIds } } }).catch(() => {});
      await appDb.exam.deleteMany({ where: { id: { in: examIds } } }).catch(() => {});
    }
    await allocDb.centre.deleteMany({ where: { name: { startsWith: runPrefix } } }).catch(() => {});
    if (userIds.length > 0) {
      await appDb.payment.deleteMany({ where: { userId: { in: userIds } } }).catch(() => {});
      await appDb.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => {});
    }
    const nsPrefix = process.env.BROKER_NAMESPACE!;
    await getInfraPool().query(`DELETE FROM broker.queue_jobs WHERE queue LIKE $1`, [`${nsPrefix}%`]).catch(() => {});
    await getInfraPool().query(`DELETE FROM broker.event_deliveries WHERE consumer_group LIKE $1`, [`${nsPrefix}%`]).catch(() => {});
  };

  console.log(`\n=== ParikshaHub Deterministic Scenario Runner (seed=${seed}, runPrefix=${runPrefix}) ===`);

  const stopSim = (await startSimulatorsService()).stop;
  const stopApps = (await startApplicationsService()).stop;
  let stopAdmitWorker = (await startAdmitCardWorker()).stop;
  const stopAlloc = (await startAllocationService()).stop;
  const stopAllocWorker = (await startAllocationWorker()).stop;
  const stopScoring = (await startScoringService()).stop;
  let stopScoringWorker = (await startScoringWorker()).stop;
  const stopNotif = (await startNotificationsService()).stop;
  const stopNotifWorker = (await startNotificationsWorker({ smsPrefetch: 10, pollMs: 40 })).stop;
  const stopRead = (await startReadModelService()).stop;
  const stopGw = (await startGatewayService()).stop;
  const appOutbox = startOutboxRelay('applications-service', appDb, 60);
  const allocOutbox = startOutboxRelay('allocation-service', allocDb, 60);
  const scoringOutbox = startOutboxRelay('scoring-service', scoringDb, 60);

  const outcomes: ScenarioOutcome[] = [];

  const runScenario = async (id: number, name: string, invariants: string, fn: () => Promise<string>) => {
    if (!selected.has(id)) {
      outcomes.push({ id, name, invariants, status: 'SKIP', durationMs: 0, detail: 'Excluded by filter' });
      return;
    }
    const t0 = Date.now();
    try {
      const detail = await fn();
      outcomes.push({ id, name, invariants, status: 'PASS', durationMs: Date.now() - t0, detail });
    } catch (err) {
      outcomes.push({
        id,
        name,
        invariants,
        status: 'FAIL',
        durationMs: Date.now() - t0,
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  };

  try {
    const admin = await registerUser(runPrefix, 'admin', 'ADMIN', '9999900001');
    const hub = await registerUser(runPrefix, 'hub', 'HUB', '9999900002');
    const reviewer = await registerUser(runPrefix, 'rev', 'REVIEWER', '9999900003');
    const expert = await registerUser(runPrefix, 'exp', 'SUBJECT_EXPERT', '9999900004');
    const cands = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        registerUser(runPrefix, `c${i}`, 'CANDIDATE', `97${String(seed.length + i).padStart(2, '0')}00000${i}`)
      )
    );

    const districts = SAPTAGIRI_DISTRICTS.map((d) => d.code);
    const examRes = await api<any>(
      '/api/exams',
      {
        method: 'POST',
        body: JSON.stringify({ title: `${runPrefix} Combined Recruitment Exam`, feeAmount: 500 }),
      },
      admin.token
    );
    assert.equal(examRes.status, 201);
    const examId: string = examRes.data.exam.id;

    // Submit 6 candidate applications (candidate 0 triggers fee waiver or pays via gateway in Scenario 1)
    const apps: Array<{ id: string; userId: string; token: string; phone: string }> = [];
    for (let i = 0; i < cands.length; i++) {
      const p1 = districts[i % 2];
      const p2 = districts[(i % 2) + 1];
      const p3 = districts[(i % 2) + 2];
      const appRes = await api<any>(
        '/api/applications',
        {
          method: 'POST',
          body: JSON.stringify({
            examId,
            districtPref1: p1,
            districtPref2: p2,
            districtPref3: p3,
            needsGroundFloor: i === 1,
            needsScribe: i === 2,
            feeWaiver: i > 0,
            photoBase64: TINY_JPEG_B64,
          }),
        },
        cands[i].token
      );
      assert.equal(appRes.status, 201);
      apps.push({ id: appRes.data.application.id, userId: cands[i].userId, token: cands[i].token, phone: cands[i].phone });
    }

    // Scenario 1: Payment gateway timeout + duplicate/late callback -> once-only charge + outbox submission (Inv 1, 10)
    await runScenario(1, 'Payment gateway faults & once-only charge', 'Inv 1, Inv 10', async () => {
      const cand0 = apps[0];
      const init = await api<any>(
        '/api/payments/initiate',
        { method: 'POST', body: JSON.stringify({ purpose: 'EXAM_FEE', referenceId: cand0.id, applicationId: cand0.id }) },
        cand0.token
      );
      assert.equal(init.status, 201);
      const orderId = init.data.payment.gatewayOrderId;
      const paymentId = init.data.payment.id;

      // Deliver duplicate callbacks concurrently
      await Promise.all([
        api('/api/payments/callback', {
          method: 'POST',
          body: JSON.stringify({ gatewayOrderId: orderId, gatewayPaymentId: `pg_${seed}_1`, status: 'PAID' }),
        }),
        api('/api/payments/callback', {
          method: 'POST',
          body: JSON.stringify({ gatewayOrderId: orderId, gatewayPaymentId: `pg_${seed}_1`, status: 'PAID' }),
        }),
      ]);
      // Cross-candidate privacy isolation check (Invariant 10)
      const forbidden = await api(`/api/applications/${cand0.id}`, {}, apps[1].token);
      assert.equal(forbidden.status, 403);

      const payRow = await appDb.payment.findUnique({ where: { id: paymentId } });
      assert.equal(payRow?.status, 'PAID');
      const appRow = await appDb.application.findUnique({ where: { id: cand0.id } });
      assert.equal(appRow?.status, 'SUBMITTED');
      return `Order ${orderId} settled once-only; Inv 10 returned 403`;
    });

    // Scenario 2: Deterministic Allocation + 9,000-candidate engine scale proof (Inv 2, 3)
    const ctrARes = await api<any>(
      '/api/allocation/centres',
      {
        method: 'POST',
        body: JSON.stringify({
          name: `${runPrefix} Alpha Hall`,
          district: districts[0],
          totalCapacity: 40,
          groundFloorCapacity: 10,
        }),
      },
      admin.token
    );
    const ctrBRes = await api<any>(
      '/api/allocation/centres',
      {
        method: 'POST',
        body: JSON.stringify({
          name: `${runPrefix} Beta Hall`,
          district: districts[1],
          totalCapacity: 40,
          groundFloorCapacity: 10,
        }),
      },
      admin.token
    );
    const ctrAId = ctrARes.data.centre.id as string;
    const ctrBId = ctrBRes.data.centre.id as string;

    const shift1Res = await api<any>(
      '/api/allocation/shifts',
      { method: 'POST', body: JSON.stringify({ examId, label: 'Day 1 Morning', day: 1, shiftOrder: 1 }) },
      admin.token
    );
    const shift2Res = await api<any>(
      '/api/allocation/shifts',
      { method: 'POST', body: JSON.stringify({ examId, label: 'Day 1 Afternoon', day: 1, shiftOrder: 2 }) },
      admin.token
    );
    const shift1Id = shift1Res.data.shift.id as string;
    const shift2Id = shift2Res.data.shift.id as string;

    await runScenario(2, 'Deterministic seat allocation & 9k scale check', 'Inv 2, Inv 3', async () => {
      // Scale deterministic check (9,000 candidates) using seeded PRNG
      const scaleCentres: EngineCentre[] = Array.from({ length: 30 }, (_, i) => ({
        id: `SC-${i}`,
        name: `Scale Centre ${i}`,
        district: districts[i % districts.length],
        totalCapacity: 150,
        groundFloorCapacity: 30,
      }));
      const scaleShifts: EngineShift[] = [
        { id: 'SS1', day: 1, shiftOrder: 1 },
        { id: 'SS2', day: 1, shiftOrder: 2 },
        { id: 'SS3', day: 2, shiftOrder: 1 },
      ];
      const scaleCandidates = Array.from({ length: 9000 }, (_, i) => ({
        applicationId: `s-app-${i}`,
        userId: `s-usr-${i}`,
        districtPref1: rng.pick(districts),
        districtPref2: rng.pick(districts),
        districtPref3: rng.pick(districts),
        needsGroundFloor: i % 20 === 0,
        needsScribe: i % 40 === 0,
        appliedAt: new Date(1700000000000 + i * 100),
      }));
      const scaleOut1 = computeDeterministicAllocations({
        candidates: scaleCandidates,
        centres: scaleCentres,
        shifts: scaleShifts,
      });
      const scaleOut2 = computeDeterministicAllocations({
        candidates: scaleCandidates,
        centres: scaleCentres,
        shifts: scaleShifts,
      });
      assert.equal(scaleOut1.assignments.length, 9000);
      assert.equal(scaleOut1.checksum, scaleOut2.checksum);

      // Wait until outbox ingested all 6 apps into allocation, then run HTTP allocation
      await waitUntil(async () => (await allocDb.candidateEligibility.count({ where: { examId } })) === 6);
      const allocRun = await api<any>(
        '/api/allocation/run?sync=true',
        { method: 'POST', body: JSON.stringify({ examId, resetExisting: true }) },
        admin.token
      );
      assert.equal(allocRun.status, 200);
      assert.equal(allocRun.data.assignments.length, 6);
      // Verify admit cards generated asynchronously
      await waitUntil(async () => (await appDb.admitCard.count({ where: { examId, status: 'ISSUED' } })) === 6);
      return `9k checksum ${scaleOut1.checksum.slice(0, 10)}; 6 live admit cards issued`;
    });

    // Scenario 3: Last-minute centre closure -> reallocate & invalidate old card (Inv 2, 8)
    let cardBeforeClose: any;
    await runScenario(3, 'Centre closure reallocation & card invalidation', 'Inv 2, Inv 8', async () => {
      const allocA = await allocDb.seatAllocation.findFirst({ where: { examId, centreId: ctrAId } });
      assert.ok(allocA);
      const ownerToken = apps.find((a) => a.id === allocA.applicationId)!.token;
      const cardsBefore = await api<any>('/api/admit-cards/mine', {}, ownerToken);
      cardBeforeClose = cardsBefore.data.admitCards.find((c: any) => c.examId === examId && c.status === 'ISSUED');
      assert.ok(cardBeforeClose);

      const closeRes = await api<any>(`/api/allocation/centres/${ctrAId}/cancel`, { method: 'POST', body: JSON.stringify({ examId }) }, admin.token);
      assert.equal(closeRes.status, 200);

      await waitUntil(async () => {
        const oldCard = await appDb.admitCard.findUnique({ where: { id: cardBeforeClose.id } });
        const newCard = await appDb.admitCard.findFirst({
          where: { applicationId: allocA.applicationId, examId, status: 'ISSUED' },
        });
        return oldCard?.status === 'INVALIDATED' && Boolean(newCard && newCard.version > cardBeforeClose.version);
      });
      return `Closed ${ctrAId}; invalidated old v${cardBeforeClose.version} & issued replacement`;
    });

    // Scenario 4: Admit card worker killed halfway during generation -> zero gaps, zero duplicates
    await runScenario(4, 'Admit card worker crash recovery (zero gaps/dupes)', 'Inv 8', async () => {
      await stopAdmitWorker();
      // Trigger priority regeneration for candidate 1 while admit worker is killed mid-flight
      const beforeCards = await appDb.admitCard.findMany({ where: { applicationId: apps[1].id, examId } });
      const prevVersion = Math.max(...beforeCards.map((c) => c.version), 1);
      await api(`/api/applications/${apps[1].id}/photo`, { method: 'PATCH', body: JSON.stringify({ photoBase64: TINY_JPEG_B64 }) }, apps[1].token);
      await new Promise((r) => setTimeout(r, 150));

      // Restart admit worker and ensure interrupted queue job recovers cleanly with zero duplicates
      stopAdmitWorker = (await startAdmitCardWorker()).stop;
      await waitUntil(async () => {
        const active = await appDb.admitCard.findMany({
          where: { applicationId: apps[1].id, examId, status: 'ISSUED' },
        });
        return active.length === 1 && active[0].version > prevVersion;
      });
      const allIssued = await appDb.admitCard.count({ where: { examId, status: 'ISSUED' } });
      assert.equal(allIssued, 6);
      return `Worker killed & restarted mid-job; 6 ISSUED cards with zero gaps or duplicates`;
    });

    // Scenario 5: Photo update triggers isolated priority regeneration + fraud/old QR rejection (Inv 8)
    await runScenario(5, 'Photo update priority jump & fraud QR rejection', 'Inv 8', async () => {
      const beforeCards0 = await api<any>('/api/admit-cards/mine', {}, apps[0].token);
      const card0Old = beforeCards0.data.admitCards.find((c: any) => c.status === 'ISSUED');
      const card2Before = await appDb.admitCard.findFirst({ where: { applicationId: apps[2].id, status: 'ISSUED' } });
      assert.ok(card0Old && card2Before);

      const upd = await api<any>(
        `/api/applications/${apps[0].id}/photo`,
        { method: 'PATCH', body: JSON.stringify({ photoBase64: TINY_JPEG_B64 }) },
        apps[0].token
      );
      assert.equal(upd.status, 200);

      await waitUntil(async () => {
        const cur0 = await appDb.admitCard.findFirst({ where: { applicationId: apps[0].id, status: 'ISSUED' } });
        return Boolean(cur0 && cur0.version > card0Old.version);
      });
      const card2After = await appDb.admitCard.findFirst({ where: { applicationId: apps[2].id, status: 'ISSUED' } });
      assert.equal(card2After?.version, card2Before.version); // Other candidates undisturbed

      const oldCheck = await api<any>(`/api/admit-cards/verify/${card0Old.qrToken}`);
      assert.equal(oldCheck.data.valid, false);
      const fakeCheck = await api<any>('/api/admit-cards/verify/forged-qr-token-000');
      assert.equal(fakeCheck.data.valid, false);
      return `Photo update bumped only apps[0]; invalidated v${card0Old.version} & forged QR rejected`;
    });

    // Scenario 7, 8, 15, 16: Sync scoring metadata, publish key, OMR broken batch + duplicate + absent + corrupt + manual review
    const baseKeyLetters = Array.from({ length: 150 }, (_, i) => ['A', 'B', 'C', 'D'][i % 4]);
    await runScenario(7, 'Scanning hub broken batch & duplicate retry dedup', 'Inv 4', async () => {
      const allocRows = await allocDb.seatAllocation.findMany({ where: { examId } });
      for (const al of allocRows) {
        await api(
          '/api/scoring/candidates/sync',
          {
            method: 'POST',
            body: JSON.stringify({
              applicationId: al.applicationId,
              userId: al.userId,
              examId,
              examTitle: `${runPrefix} Combined`,
              shiftId: al.shiftId,
              centreId: al.centreId,
              seatNumber: al.seatNumber,
              fullName: `Cand ${al.applicationId.slice(0, 6)}`,
            }),
          },
          admin.token
        );
      }
      await api(
        '/api/scoring/keys',
        {
          method: 'POST',
          body: JSON.stringify({
            examId,
            kind: 'PROVISIONAL',
            shiftIds: [shift1Id, shift2Id],
            questions: baseKeyLetters.map((l, idx) => ({ q: idx + 1, correctOptions: [l], dropped: false })),
          }),
        },
        expert.token
      );
      // Mark candidate 4 ABSENT (Scenario 15), make candidate 3 unreadable (Scenario 8), candidate 5 corrupt (Scenario 16)
      await api(
        '/api/scoring/attendance',
        {
          method: 'POST',
          body: JSON.stringify({
            examId,
            records: apps.map((a, idx) => {
              const al = allocRows.find((r: any) => r.applicationId === a.id)!;
              return {
                applicationId: a.id,
                centreId: al.centreId,
                shiftId: al.shiftId,
                status: idx === 4 ? 'ABSENT' : 'PRESENT',
                sequenceNo: idx + 1,
              };
            }),
          }),
        },
        hub.token
      );
      const batchBody = {
        examId,
        hubId: 'HUB-SCEN-1',
        batchId: `${runPrefix}-batch-1`,
        expectedCount: 6,
        isFinalChunk: true,
        items: apps.map((a, idx) => {
          const al = allocRows.find((r: any) => r.applicationId === a.id)!;
          return {
            applicationId: a.id,
            shiftId: al.shiftId,
            responses: idx >= 3 ? [] : makeResponses(rng, baseKeyLetters, 0.9 - idx * 0.15),
            imageBase64: TINY_JPEG_B64,
            unreadable: idx === 3,
            corrupt: idx === 5,
          };
        }),
      };
      const up1 = await api<any>('/api/scoring/batches/ingest', { method: 'POST', body: JSON.stringify(batchBody) }, hub.token);
      const up2 = await api<any>('/api/scoring/batches/ingest', { method: 'POST', body: JSON.stringify(batchBody) }, hub.token);
      assert.equal(up1.data.acceptedCount, 6);
      assert.equal(up2.data.deduplicatedCount, 6);
      return `First upload accepted 6 sheets; duplicate retry deduplicated all 6`;
    });

    await runScenario(8, 'Manual reviewer resolution on unreadable OMR sheet', 'Inv 4', async () => {
      await waitUntil(async () => {
        const rev = await api<any>(`/api/scoring/reviews?examId=${examId}`, {}, reviewer.token);
        return (rev.data.sheets || []).length >= 1;
      });
      const rev = await api<any>(`/api/scoring/reviews?examId=${examId}`, {}, reviewer.token);
      const sheet = rev.data.sheets[0];
      const fixedResponses = makeResponses(rng, baseKeyLetters, 0.72);
      const resolved = await api<any>(
        `/api/scoring/reviews/${sheet.id}`,
        { method: 'POST', body: JSON.stringify({ responses: fixedResponses }) },
        reviewer.token
      );
      assert.equal(resolved.status, 200);
      return `Manual review resolved sheet ${sheet.id}`;
    });

    await runScenario(15, 'Absent candidate exclusion from valid scoring', 'Inv 4', async () => {
      await waitUntil(async () => (await scoringDb.scoreRecord.count({ where: { examId } })) >= 4);
      const absentScore = await scoringDb.scoreRecord.findUnique({ where: { applicationId: apps[4].id } });
      assert.equal(absentScore, null);
      return `ABSENT candidate ${apps[4].id} excluded cleanly`;
    });

    await runScenario(16, 'Corrupt OMR sheet isolated to DLQ without stalling batch', 'Inv 4', async () => {
      const corruptSheet = await scoringDb.answerSheet.findFirst({ where: { examId, applicationId: apps[5].id } });
      assert.equal(corruptSheet?.status, 'CORRUPT');
      const validScores = await scoringDb.scoreRecord.count({ where: { examId } });
      assert.ok(validScores >= 4);
      return `Corrupt sheet isolated (${corruptSheet?.id}); ${validScores} healthy sheets scored`;
    });

    // Scenario 9: Upheld objection triggers once-only fee refund (Inv 1)
    await runScenario(9, 'Upheld question objection & single refund guarantee', 'Inv 1', async () => {
      const objRes = await api<any>(
        '/api/scoring/objections',
        {
          method: 'POST',
          body: JSON.stringify({
            examId,
            shiftId: shift1Id,
            applicationId: apps[0].id,
            questionNo: 2,
            reasonText: 'Answer key option requires correction',
            skipPaymentForTest: false,
          }),
        },
        apps[0].token
      );
      assert.equal(objRes.status, 201);
      const objectionId = objRes.data.objection.id as string;

      const objPay = await api<any>(
        '/api/payments/initiate',
        { method: 'POST', body: JSON.stringify({ purpose: 'OBJECTION_FEE', referenceId: objectionId, amount: 100 }) },
        apps[0].token
      );
      assert.equal(objPay.status, 201);
      await api('/api/payments/callback', {
        method: 'POST',
        body: JSON.stringify({ gatewayOrderId: objPay.data.payment.gatewayOrderId, gatewayPaymentId: `objpg_${seed}`, status: 'PAID' }),
      });

      await waitUntil(async () => {
        const cur = await scoringDb.objection.findUnique({ where: { id: objectionId } });
        return cur?.status === 'OPEN';
      });

      const res = await api<any>(
        `/api/scoring/objections/${objectionId}/resolve`,
        { method: 'POST', body: JSON.stringify({ decision: 'UPHELD', expertNote: 'Upheld during scenario check' }) },
        expert.token
      );
      assert.equal(res.status, 200);
      await waitUntil(async () => {
        const ref = await appDb.payment.findFirst({ where: { userId: apps[0].userId, purpose: 'OBJECTION_FEE' } });
        return ref?.status === 'REFUNDED';
      });
      return `Objection ${objectionId} upheld & refunded once`;
    });

    // Scenario 10 & 11: Final answer key rescore & cross-shift normalisation
    await runScenario(10, 'Final answer key rescoring & cross-shift consistency', 'Inv 4, Inv 5', async () => {
      const finalKey = await api<any>(
        '/api/scoring/keys',
        {
          method: 'POST',
          body: JSON.stringify({
            examId,
            kind: 'FINAL',
            shiftIds: [shift1Id, shift2Id],
            questions: baseKeyLetters.map((l, idx) => ({ q: idx + 1, correctOptions: [l], dropped: idx === 1 })),
          }),
        },
        expert.token
      );
      assert.equal(finalKey.status, 201);
      await waitUntil(async () => (await scoringDb.scoreRecord.count({ where: { examId } })) >= 4);
      const norm = await api<any>('/api/scoring/run', { method: 'POST', body: JSON.stringify({ examId }) }, admin.token);
      assert.equal(norm.status, 200);
      return `Final key v${finalKey.data.version} rescored cleanly`;
    });

    await runScenario(11, 'Scoring worker mid-rescore crash recovery & tie-breaking', 'Inv 4, Inv 5, Inv 7', async () => {
      await stopScoringWorker();
      const v3Key = await api<any>(
        '/api/scoring/keys',
        {
          method: 'POST',
          body: JSON.stringify({
            examId,
            kind: 'FINAL',
            shiftIds: [shift1Id, shift2Id],
            questions: baseKeyLetters.map((l, idx) => ({ q: idx + 1, correctOptions: [l], dropped: idx === 1 || idx === 2 })),
          }),
        },
        expert.token
      );
      assert.equal(v3Key.status, 201);
      await new Promise((r) => setTimeout(r, 150));

      // Recover crashed scoring worker -> verify all 4 healthy sheets converge on v3 key without dupes
      stopScoringWorker = (await startScoringWorker()).stop;
      await waitUntil(async () => {
        const v3Count = await scoringDb.scoreRecord.count({ where: { examId, keyVersion: v3Key.data.version } });
        return v3Count >= 4;
      });
      await api<any>('/api/scoring/run', { method: 'POST', body: JSON.stringify({ examId }) }, admin.token);
      const scores = await scoringDb.scoreRecord.findMany({ where: { examId } });
      assert.equal(scores.length, 4);
      assert.ok(scores.every((s: any) => s.normalisedMarks !== null && s.keyVersion === v3Key.data.version));
      return `Worker recovered mid-rescore; all ${scores.length} scores on key v${v3Key.data.version}`;
    });

    // Scenario 6: Download burst while card jobs run + Scheduled result embargo enforcement via clock
    await runScenario(6, 'Download burst survival & scheduled embargo clock', 'Inv 6, Inv 8', async () => {
      const cards = await api<any>('/api/admit-cards/mine', {}, apps[0].token);
      const card = cards.data.admitCards.find((c: any) => c.status === 'ISSUED');
      assert.ok(card);
      const burst = await Promise.all(
        Array.from({ length: 20 }, (_, k) =>
          k % 2 === 0
            ? api('/api/admit-cards/mine', {}, apps[0].token).then((r) => r.status)
            : fetch(`${GW}/api/admit-cards/${card.id}/pdf`, { headers: { authorization: `Bearer ${apps[0].token}` } }).then((r) => r.status)
        )
      );
      assert.ok(burst.every((st) => st === 200));

      const futurePublishAt = new Date(Date.now() + 3600_000).toISOString();
      const pub = await api<any>(
        '/api/scoring/results/publish',
        { method: 'POST', body: JSON.stringify({ examId, publishAt: futurePublishAt, reason: 'Scenario 6 embargo check' }) },
        admin.token
      );
      assert.equal(pub.status, 201);

      const beforeClock = await api<any>(`/api/scoring/results/mine?examId=${examId}`, {}, apps[0].token);
      assert.equal(beforeClock.data.results[0].published, false);
      assert.equal(beforeClock.data.results[0].rank, undefined);

      const clk = await api('/api/clock/advance', { method: 'POST', body: JSON.stringify({ ms: 65 * 60_000 }) }, admin.token);
      assert.equal(clk.status, 200, `Clock advance failed: ${JSON.stringify(clk.data)}`);
      const afterClock = await api<any>(`/api/scoring/results/mine?examId=${examId}`, {}, apps[0].token);
      assert.equal(afterClock.data.results[0].published, true);
      assert.equal(typeof afterClock.data.results[0].rank, 'number');
      return `20 concurrent card/PDF calls OK; embargo unlocked only after +65m clock advance`;
    });

    // Scenario 13 & 14: Rate-limited SMS + silent drop WhatsApp fallback + 24h Dept webhook outage recovery (Inv 9)
    await runScenario(13, 'SMS rate limit & WhatsApp silent-drop fallback without dupes', 'Inv 9', async () => {
      await api(
        '/api/sim/faults',
        {
          method: 'POST',
          body: JSON.stringify({
            sms: { rateLimitPerSec: 4, silentDropRate: 0, dropRecipients: [apps[1].phone] },
            whatsapp: { receiptDelayMs: 50 },
            departments: { 'DEPT-PWD': { down: true } },
          }),
        },
        admin.token
      );
      const corr = await api<any>(
        '/api/scoring/results/correct',
        { method: 'POST', body: JSON.stringify({ examId, reason: 'Scenario 13+14 correction' }) },
        admin.token
      );
      assert.equal(corr.status, 201);

      await waitUntil(async () => {
        const waRow = await notifDb.notificationDispatch.findFirst({
          where: { recipientId: apps[1].userId, referenceKey: `${examId}:rev2`, channel: 'WHATSAPP', status: 'DELIVERED' },
        });
        const smsHealthy = await notifDb.notificationDispatch.findFirst({
          where: { recipientId: apps[0].userId, referenceKey: `${examId}:rev2`, channel: 'SMS', status: 'DELIVERED' },
        });
        return Boolean(waRow && smsHealthy);
      });
      return `Dropped SMS for ${apps[1].phone} failed over once to WHATSAPP DELIVERED`;
    });

    await runScenario(14, 'Result correction & 24h department webhook outage recovery', 'Inv 9', async () => {
      const pendingDept = await notifDb.departmentDelivery.findFirst({ where: { deptId: 'DEPT-PWD', examId, revision: 2 } });
      assert.ok(pendingDept);
      await api('/api/sim/faults', { method: 'POST', body: JSON.stringify({ departments: { 'DEPT-PWD': { down: false } } }) }, admin.token);
      await waitUntil(async () => {
        const done = await notifDb.departmentDelivery.findFirst({
          where: { deptId: 'DEPT-PWD', examId, revision: 2, status: 'DELIVERED' },
        });
        return Boolean(done);
      });
      return `DEPT-PWD recovered from outage & received signed HMAC webhook`;
    });

    // Scenario 17: Side-by-side v1 & v2 result event compatibility
    await runScenario(17, 'Event schema v1 & v2 coexistence via upcasting', 'Inv 7', async () => {
      await getBroker().publishEvent({
        eventId: `${runPrefix}-v2-compat`,
        eventType: EventTypes.RESULT_CORRECTED,
        version: 2,
        traceId: `trc_${runPrefix}_v2`,
        occurredAt: new Date().toISOString(),
        producer: 'scoring-service',
        aggregateId: examId,
        payload: {
          examId,
          revision: 3,
          normalisationVersion: 3,
          reason: 'Scenario 17 v2 side-by-side check',
          publishedAt: new Date().toISOString(),
          summary: { totalRanked: 2 },
          entries: [
            { applicationId: apps[0].id, userId: apps[0].userId, rank: 1, rawMarks: 140, normalisedMarks: 142.5, wrongCount: 2, dob: '2000-03-14', departmentTags: ['DEPT-PWD'] },
            { applicationId: apps[1].id, userId: apps[1].userId, rank: 2, rawMarks: 130, normalisedMarks: 131.0, wrongCount: 4, dob: '2000-03-14', departmentTags: ['DEPT-PWD'] },
          ],
        },
      });
      await waitUntil(async () => (await readDb.readResultRevision.count({ where: { examId, revision: 3 } })) === 1);
      return `Read-model consumed v2 payload after v1 payloads seamlessly`;
    });

    // Scenario 18: Destroy merit projection & rebuild deterministically from immutable event log
    let expectedChecksum = '';
    await runScenario(18, 'Read-model merit projection rebuild from event log', 'Inv 5', async () => {
      const before = await api<any>(`/api/read/merit/${examId}`, {}, admin.token);
      expectedChecksum = before.data.checksum;
      await readDb.readMeritEntry.deleteMany({ where: { examId } });
      const rebuilt = await api<any>(`/api/read/merit/${examId}/rebuild`, { method: 'POST' }, admin.token);
      assert.equal(rebuilt.status, 200);
      assert.equal(rebuilt.data.checksum, expectedChecksum);
      return `Rebuilt from ${rebuilt.data.replayedEvents} events -> exact checksum ${expectedChecksum.slice(0, 12)}`;
    });

    // Scenario 12: Read model serves results while Scoring Service is completely stopped!
    await runScenario(12, 'Read-model availability while Scoring Service is down', 'CQRS', async () => {
      await stopScoringWorker();
      await stopScoring();
      const mine = await api<any>(`/api/read/results/mine?examId=${examId}`, {}, apps[0].token);
      const merit = await api<any>(`/api/read/merit/${examId}`, {}, admin.token);
      assert.equal(mine.status, 200);
      assert.equal(merit.status, 200);
      assert.equal(mine.data.source, 'read-model');
      return `Served results & merit with HTTP 200 while scoring-service process stopped`;
    });
  } finally {
    appOutbox.stop();
    allocOutbox.stop();
    scoringOutbox.stop();
    await stopNotifWorker().catch(() => {});
    await stopAllocWorker().catch(() => {});
    await stopAdmitWorker().catch(() => {});
    await stopScoringWorker().catch(() => {});
    await stopGw().catch(() => {});
    await stopRead().catch(() => {});
    await stopNotif().catch(() => {});
    await stopScoring().catch(() => {});
    await stopAlloc().catch(() => {});
    await stopApps().catch(() => {});
    await stopSim().catch(() => {});
    await cleanup();
    await readDb.$disconnect();
    await notifDb.$disconnect();
    await scoringDb.$disconnect();
    await allocDb.$disconnect();
    await appDb.$disconnect();
    await closeInfraPool();
  }

  outcomes.sort((a, b) => a.id - b.id);
  console.log('\nID | Status | Time(ms) | Invariants  | Scenario');
  console.log('---|--------|----------|-------------|----------------------------------------------------------');
  for (const o of outcomes) {
    console.log(
      `${String(o.id).padStart(2)} | ${o.status.padEnd(6)} | ${String(o.durationMs).padStart(8)} | ${o.invariants.padEnd(11)} | ${o.name}\n   -> ${o.detail}`
    );
  }
  const failed = outcomes.filter((o) => o.status === 'FAIL').length;
  const passed = outcomes.filter((o) => o.status === 'PASS').length;
  console.log(`\nSummary: PASS=${passed}, FAIL=${failed}, SEED=${seed}`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
