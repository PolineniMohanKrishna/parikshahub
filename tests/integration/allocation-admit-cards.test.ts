import crypto from 'crypto';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://postgres@localhost:5432/parikshahub';
process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
process.env.BROKER_LOCK_SECONDS = '1';
process.env.BROKER_NAMESPACE = 'itest_alloc_';

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startOutboxRelay, closeInfraPool, getInfraPool } from '../../packages/shared/src/index';
import { getApplicationsDb } from '../../services/applications/src/db';
import { startApplicationsService } from '../../services/applications/src/app';
import { startAdmitCardWorker } from '../../services/applications/src/worker';
import { getAllocationDb } from '../../services/allocation/src/db';
import { startAllocationService } from '../../services/allocation/src/app';
import { startAllocationWorker } from '../../services/allocation/src/worker';
import { startSimulatorsService } from '../../services/simulators/src/app';
import { startGatewayService } from '../../services/gateway/src/app';

process.env.APPLICATIONS_PORT = '4231';
process.env.ALLOCATION_PORT = '4232';
process.env.SIMULATORS_PORT = '4236';
process.env.GATEWAY_PORT = '4230';
process.env.APPLICATIONS_URL = 'http://localhost:4231';
process.env.ALLOCATION_URL = 'http://localhost:4232';
process.env.SIMULATORS_URL = 'http://localhost:4236';
process.env.GATEWAY_URL = 'http://localhost:4230';

const GW = 'http://localhost:4230';

async function waitUntil(fn: () => Promise<boolean>, timeoutMs = 15000, stepMs = 80) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error('Timed out waiting for condition');
}

describe('Allocation & Admit Cards (Scenarios 2, 3, 4, 5, 6 and Invariants 2, 3, 8)', () => {
  const appDb = getApplicationsDb();
  const allocDb = getAllocationDb();

  let stopSim: () => Promise<void>;
  let stopApps: () => Promise<void>;
  let stopAlloc: () => Promise<void>;
  let stopGw: () => Promise<void>;
  let stopAppOutbox: () => void;
  let stopAllocOutbox: () => void;
  let stopAllocWorker: () => Promise<void>;
  const extraWorkers: Array<{ stop: () => Promise<void> }> = [];

  const testPrefix = 'alloc-test';
  const examTitle = 'Allocation Test Exam 2026';

  async function cleanup() {
    const users = await appDb.user.findMany({
      where: { email: { startsWith: testPrefix } },
      select: { id: true },
    });
    const userIds = users.map((u) => u.id);
    if (userIds.length > 0) {
      await appDb.admitCard.deleteMany({ where: { userId: { in: userIds } } });
      await appDb.payment.deleteMany({ where: { userId: { in: userIds } } });
      await appDb.application.deleteMany({ where: { userId: { in: userIds } } });
    }
    const exams = await appDb.exam.findMany({ where: { title: examTitle }, select: { id: true } });
    const examIds = exams.map((e) => e.id);
    await allocDb.seatAllocation.deleteMany({
      where: {
        OR: [
          ...(examIds.length > 0 ? [{ examId: { in: examIds } }] : []),
          { centreId: { startsWith: '0CTR-' } },
          { centreId: { startsWith: 'TCTR-' } },
        ],
      },
    });
    if (examIds.length > 0) {
      await allocDb.candidateEligibility.deleteMany({ where: { examId: { in: examIds } } });
      await allocDb.allocationRun.deleteMany({ where: { examId: { in: examIds } } });
      await allocDb.shift.deleteMany({ where: { examId: { in: examIds } } });
      await getInfraPool()
        .query(`DELETE FROM broker.queue_jobs WHERE payload->>'examId' = ANY($1::text[])`, [examIds])
        .catch(() => {});
    }
    await allocDb.centre.deleteMany({
      where: { OR: [{ id: { startsWith: '0CTR-' } }, { id: { startsWith: 'TCTR-' } }] },
    });
    await appDb.exam.deleteMany({ where: { title: examTitle } });
    await appDb.user.deleteMany({ where: { email: { startsWith: testPrefix } } });
    await getInfraPool()
      .query(`DELETE FROM broker.queue_jobs WHERE queue LIKE 'itest_alloc_%'`)
      .catch(() => {});
    await getInfraPool()
      .query(`DELETE FROM broker.event_deliveries WHERE consumer_group LIKE 'itest_alloc_%'`)
      .catch(() => {});
  }

  before(async () => {
    await cleanup();
    const sim = await startSimulatorsService();
    stopSim = sim.stop;
    const apps = await startApplicationsService();
    stopApps = apps.stop;
    const alloc = await startAllocationService();
    stopAlloc = alloc.stop;
    const gw = await startGatewayService();
    stopGw = gw.stop;

    stopAppOutbox = startOutboxRelay('applications-service', appDb, 60).stop;
    stopAllocOutbox = startOutboxRelay('allocation-service', allocDb, 60).stop;
    stopAllocWorker = (await startAllocationWorker()).stop;
  });

  after(async () => {
    for (const w of extraWorkers) {
      await w.stop().catch(() => {});
    }
    stopAppOutbox?.();
    stopAllocOutbox?.();
    await stopAllocWorker?.();
    await stopGw?.();
    await stopAlloc?.();
    await stopApps?.();
    await stopSim?.();
    await cleanup().catch(() => {});
    await allocDb.$disconnect();
    await appDb.$disconnect();
    await closeInfraPool();
  });

  it('runs allocation, centre cancellation (Scenario 3), worker kill recovery (Scenario 4), priority photo reissue (Scenario 5), and live status/QR (Scenarios 6 & Inv 8)', async () => {
    // 1. Register Admin + 8 Candidates
    const admin = await fetch(`${GW}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: `${testPrefix}-admin@pariksha.gov`,
        password: 'password123',
        fullName: 'Controller',
        phone: '9999900100',
        dob: '1980-01-01',
        role: 'ADMIN',
      }),
    }).then((r) => r.json() as Promise<any>);

    const { exam } = await fetch(`${GW}/api/exams`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({ title: examTitle, feeAmount: 500 }),
    }).then((r) => r.json() as Promise<any>);

    // Create 3 isolated test centres sorting before seeded CTR-* centres so seeded data is untouched
    for (const [id, d] of [
      ['0CTR-D01', 'D01'],
      ['0CTR-D02', 'D02'],
      ['0CTR-D03', 'D03'],
    ]) {
      await fetch(`${GW}/api/allocation/centres`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${admin.token}` },
        body: JSON.stringify({ id, name: `Test Centre ${d}`, district: d, totalCapacity: 20, groundFloorCapacity: 4 }),
      });
    }
    for (const [id, label, order] of [
      [`${exam.id}-S1`, 'Day 1 Morning', 1],
      [`${exam.id}-S2`, 'Day 1 Afternoon', 2],
    ]) {
      await fetch(`${GW}/api/allocation/shifts`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${admin.token}` },
        body: JSON.stringify({ id, examId: exam.id, label, day: 1, shiftOrder: order }),
      });
    }

    const candidates: Array<{ token: string; userId: string; appId: string }> = [];
    for (let i = 0; i < 8; i++) {
      const c = await fetch(`${GW}/api/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: `${testPrefix}-cand${i}@example.com`,
          password: 'password123',
          fullName: `Candidate ${i}`,
          phone: `999990010${i}`,
          dob: '2001-01-10',
        }),
      }).then((r) => r.json() as Promise<any>);

      // First 4 prefer D01, next 4 prefer D02 (always 3 distinct districts)
      const pref1 = i < 4 ? 'D01' : 'D02';
      const pref2 = i < 4 ? 'D02' : 'D03';
      const pref3 = i < 4 ? 'D03' : 'D01';
      const appRes = await fetch(`${GW}/api/applications`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${c.token}` },
        body: JSON.stringify({
          examId: exam.id,
          districtPref1: pref1,
          districtPref2: pref2,
          districtPref3: pref3,
          needsGroundFloor: i === 0,
          needsScribe: i === 0,
          feeWaiver: true,
        }),
      }).then((r) => r.json() as Promise<any>);
      candidates.push({ token: c.token, userId: c.user.id, appId: appRes.application.id });
    }

    // Wait for application.submitted events to populate CandidateEligibility
    await waitUntil(async () => {
      const count = await allocDb.candidateEligibility.count({ where: { examId: exam.id } });
      return count === 8;
    });

    // 2. Run allocation asynchronously
    const runRes = await fetch(`${GW}/api/allocation/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({ examId: exam.id, resetExisting: false }),
    });
    assert.equal(runRes.status, 202);

    // Wait for allocation + admit card QUEUED entries
    await waitUntil(async () => {
      const cards = await appDb.admitCard.count({ where: { examId: exam.id } });
      return cards === 8;
    });

    // Scenario 6: Before worker finishes, candidate checks admit card status and sees QUEUED cleanly
    const earlyStatus = await fetch(`${GW}/api/admit-cards/mine`, {
      headers: { authorization: `Bearer ${candidates[0].token}` },
    }).then((r) => r.json() as Promise<any>);
    assert.equal(earlyStatus.admitCards[0].status, 'QUEUED');

    // Scenario 4: Start 2 admit-card workers, kill worker1 mid-run, verify worker2 completes all 8 with no gaps/duplicates
    const worker1 = await startAdmitCardWorker({ bulkPrefetch: 1, bulkDelayMs: 120 });
    const worker2 = await startAdmitCardWorker({ bulkPrefetch: 2, bulkDelayMs: 40 });
    extraWorkers.push(worker1, worker2);
    setTimeout(() => {
      void worker1.stop();
    }, 150);

    await waitUntil(async () => {
      const issued = await appDb.admitCard.count({ where: { examId: exam.id, status: 'ISSUED' } });
      return issued === 8;
    });
    await worker2.stop();

    // Verify PDF download & QR verification (Invariant 8)
    const c0Cards = await fetch(`${GW}/api/admit-cards/mine`, {
      headers: { authorization: `Bearer ${candidates[0].token}` },
    }).then((r) => r.json() as Promise<any>);
    const card0 = c0Cards.admitCards[0];
    assert.equal(card0.status, 'ISSUED');
    assert.equal(card0.isGroundFloor, true);

    const pdfResp = await fetch(`${GW}/api/admit-cards/${card0.id}/pdf`, {
      headers: { authorization: `Bearer ${candidates[0].token}` },
    });
    assert.equal(pdfResp.status, 200);
    const pdfBytes = Buffer.from(await pdfResp.arrayBuffer());
    assert.ok(pdfBytes.toString('utf8', 0, 5).startsWith('%PDF-'));

    // Cross-candidate download forbidden (Invariant 10)
    const crossPdf = await fetch(`${GW}/api/admit-cards/${card0.id}/pdf`, {
      headers: { authorization: `Bearer ${candidates[1].token}` },
    });
    assert.equal(crossPdf.status, 403);

    const qrValid = await fetch(`${GW}/api/admit-cards/verify/${card0.qrToken}`).then((r) => r.json() as Promise<any>);
    assert.equal(qrValid.valid, true);
    assert.equal(qrValid.status, 'ISSUED');

    // 3. Scenario 3: Cancel candidate 0's centre -> only its candidates move; other centres stay untouched; old QR invalid; new card issued!
    const cancelledCentreId = card0.centreId as string;
    const unaffectedBefore = await allocDb.seatAllocation.findMany({
      where: { examId: exam.id, centreId: { not: cancelledCentreId } },
      orderBy: { applicationId: 'asc' },
    });

    const cancelRes = await fetch(`${GW}/api/allocation/centres/${cancelledCentreId}/cancel`, {
      method: 'POST',
      headers: { authorization: `Bearer ${admin.token}` },
    }).then((r) => r.json() as Promise<any>);
    assert.equal(cancelRes.displacedCount, 4);
    assert.equal(cancelRes.reallocatedCount, 4);

    // Unaffected candidates remained untouched
    const unaffectedAfter = await allocDb.seatAllocation.findMany({
      where: { examId: exam.id, centreId: { not: cancelledCentreId }, allocationVersion: 1 },
      orderBy: { applicationId: 'asc' },
    });
    assert.deepEqual(
      unaffectedBefore.map((s) => `${s.applicationId}:${s.centreId}:${s.seatNumber}:${s.shiftId}`),
      unaffectedAfter.map((s) => `${s.applicationId}:${s.centreId}:${s.seatNumber}:${s.shiftId}`)
    );

    // Restore seeded centre active state if a seeded centre was used
    if (!cancelledCentreId.startsWith('0CTR-') && !cancelledCentreId.startsWith('TCTR-')) {
      await allocDb.centre.update({
        where: { id: cancelledCentreId },
        data: { active: true, cancelledAt: null },
      });
    }

    // Start worker so priority reissues complete
    const worker3 = await startAdmitCardWorker({ priorityPrefetch: 4 });
    extraWorkers.push(worker3);
    await waitUntil(async () => {
      const v2Issued = await appDb.admitCard.count({
        where: { examId: exam.id, version: 2, status: 'ISSUED' },
      });
      return v2Issued === 4;
    });

    // Old QR token from card0 (TCTR-D01) MUST show invalid everywhere!
    const qrOld = await fetch(`${GW}/api/admit-cards/verify/${card0.qrToken}`).then((r) => r.json() as Promise<any>);
    assert.equal(qrOld.valid, false);
    assert.equal(qrOld.status, 'INVALIDATED');
    assert.equal(qrOld.invalidatedReason, 'CENTRE_CANCELLED');

    // 4. Scenario 5: Candidate 4 updates photo -> old card invalid immediately & priority v2 jumps ahead!
    const c4CardsBefore = await fetch(`${GW}/api/admit-cards/mine`, {
      headers: { authorization: `Bearer ${candidates[4].token}` },
    }).then((r) => r.json() as Promise<any>);
    const c4OldQr = c4CardsBefore.admitCards[0].qrToken;

    const patchRes = await fetch(`${GW}/api/applications/${candidates[4].appId}/photo`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${candidates[4].token}` },
      body: JSON.stringify({ photoBase64: Buffer.from('updated-photo-bytes').toString('base64') }),
    }).then((r) => r.json() as Promise<any>);
    assert.equal(patchRes.application.reissuedCard.version, 2);

    const qrC4Old = await fetch(`${GW}/api/admit-cards/verify/${c4OldQr}`).then((r) => r.json() as Promise<any>);
    assert.equal(qrC4Old.valid, false);
    assert.equal(qrC4Old.invalidatedReason, 'PHOTO_UPDATED');

    await waitUntil(async () => {
      const c = await appDb.admitCard.findUnique({ where: { id: patchRes.application.reissuedCard.id } });
      return c?.status === 'ISSUED';
    });

    await worker3.stop();
  });
});
