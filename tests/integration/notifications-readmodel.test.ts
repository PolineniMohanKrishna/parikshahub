import crypto from 'crypto';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://postgres@localhost:5432/parikshahub';
process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
process.env.BROKER_LOCK_SECONDS = '1';
process.env.BROKER_NAMESPACE = 'itest_notif_';

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  startOutboxRelay,
  closeInfraPool,
  getInfraPool,
  getBroker,
  resetClock,
  EventTypes,
} from '../../packages/shared/src/index';
import { getApplicationsDb } from '../../services/applications/src/db';
import { startApplicationsService } from '../../services/applications/src/app';
import { getNotificationsDb } from '../../services/notifications/src/db';
import { startNotificationsService } from '../../services/notifications/src/app';
import { startNotificationsWorker } from '../../services/notifications/src/worker';
import { getReadModelDb } from '../../services/read-model/src/db';
import { startReadModelService } from '../../services/read-model/src/app';
import { startSimulatorsService } from '../../services/simulators/src/app';
import { startGatewayService } from '../../services/gateway/src/app';

process.env.APPLICATIONS_PORT = '4251';
process.env.SCORING_PORT = '4253';
process.env.NOTIFICATIONS_PORT = '4254';
process.env.READ_MODEL_PORT = '4255';
process.env.SIMULATORS_PORT = '4256';
process.env.GATEWAY_PORT = '4250';
process.env.APPLICATIONS_URL = 'http://localhost:4251';
process.env.SCORING_URL = 'http://localhost:4253';
process.env.NOTIFICATIONS_URL = 'http://localhost:4254';
process.env.READ_MODEL_URL = 'http://localhost:4255';
process.env.SIMULATORS_URL = 'http://localhost:4256';
process.env.GATEWAY_URL = 'http://localhost:4250';

const GW = 'http://localhost:4250';

async function waitUntil(fn: () => Promise<boolean>, timeoutMs = 20000, stepMs = 80) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error('Timed out waiting for condition');
}

describe('Notifications, Read Model Surviving Downtime, Dept Outage, Versioning & Rebuild (Scenarios 12, 13, 14, 17, 18 & Inv 9)', () => {
  const appDb = getApplicationsDb();
  const notifDb = getNotificationsDb();
  const readDb = getReadModelDb();

  let stopSim: () => Promise<void>;
  let stopApps: () => Promise<void>;
  let stopNotif: () => Promise<void>;
  let stopNotifWorker: () => Promise<void>;
  let stopRead: () => Promise<void>;
  let stopGw: () => Promise<void>;
  let stopAppOutbox: () => void;

  const testPrefix = 'notif-test';
  const examId = 'exam-notif-read-2026';

  async function cleanup() {
    await resetClock().catch(() => {});
    await fetch(`${GW}/api/sim/faults/reset`, { method: 'POST' }).catch(() => {});
    const users = await appDb.user.findMany({
      where: { email: { startsWith: testPrefix } },
      select: { id: true },
    });
    const userIds = users.map((u) => u.id);
    if (userIds.length > 0) {
      await notifDb.notificationDispatch.deleteMany({ where: { recipientId: { in: userIds } } });
      await notifDb.contactDirectory.deleteMany({ where: { userId: { in: userIds } } });
    }
    await notifDb.departmentDelivery.deleteMany({ where: { examId } });
    await notifDb.processedEvent.deleteMany({ where: { eventId: { startsWith: 'evt-notif-' } } });
    await readDb.readMeritEntry.deleteMany({ where: { examId } });
    await readDb.readResultRevision.deleteMany({ where: { examId } });
    await readDb.readEventLog.deleteMany({ where: { aggregateId: examId } });
    await readDb.processedEvent.deleteMany({ where: { eventId: { startsWith: 'evt-notif-' } } });
    await appDb.user.deleteMany({ where: { email: { startsWith: testPrefix } } });
    await getInfraPool()
      .query(`DELETE FROM broker.queue_jobs WHERE queue LIKE 'itest_notif_%'`)
      .catch(() => {});
    await getInfraPool()
      .query(`DELETE FROM broker.event_deliveries WHERE consumer_group LIKE 'itest_notif_%'`)
      .catch(() => {});
  }

  before(async () => {
    await cleanup();
    stopSim = (await startSimulatorsService()).stop;
    stopApps = (await startApplicationsService()).stop;
    stopNotif = (await startNotificationsService()).stop;
    stopNotifWorker = (await startNotificationsWorker({ smsPrefetch: 10, pollMs: 40 })).stop;
    stopRead = (await startReadModelService()).stop;
    stopGw = (await startGatewayService()).stop;
    stopAppOutbox = startOutboxRelay('applications-service', appDb, 60).stop;
  });

  after(async () => {
    stopAppOutbox?.();
    await stopNotifWorker?.();
    await stopGw?.();
    await stopRead?.();
    await stopNotif?.();
    await stopApps?.();
    await stopSim?.();
    await cleanup().catch(() => {});
    await readDb.$disconnect();
    await notifDb.$disconnect();
    await appDb.$disconnect();
    await closeInfraPool();
  });

  it('delivers rate-limited SMS + WhatsApp fallback without duplicates (13, Inv 9), recovers 24h dept outage (14), reads without scoring (12), mixes v1/v2 (17), and rebuilds merit identically (18)', async () => {
    const admin = await fetch(`${GW}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: `${testPrefix}-admin@pariksha.gov`,
        password: 'password123',
        fullName: 'Admin Read',
        phone: '9999900900',
        dob: '1980-01-01',
        role: 'ADMIN',
      }),
    }).then((r) => r.json() as Promise<any>);

    const candidates: Array<{ userId: string; token: string; phone: string }> = [];
    for (let i = 0; i < 6; i++) {
      const phone = `98000000${i}`;
      const c = await fetch(`${GW}/api/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: `${testPrefix}-c${i}@example.com`,
          password: 'password123',
          fullName: `Notif Cand ${i}`,
          phone,
          dob: `2000-01-0${i + 1}`,
        }),
      }).then((r) => r.json() as Promise<any>);
      candidates.push({ userId: c.user.id, token: c.token, phone });
    }

    const broker = getBroker();
    // Sync candidate phones into notifications ContactDirectory via APPLICATION_SUBMITTED
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      await broker.publishEvent({
        eventId: `evt-notif-contact-${testPrefix}-${i}`,
        eventType: EventTypes.APPLICATION_SUBMITTED,
        version: 1,
        traceId: `trace-notif-contact-${i}`,
        occurredAt: new Date().toISOString(),
        producer: 'applications-service',
        aggregateId: `app-${testPrefix}-${i}`,
        payload: {
          userId: cand.userId,
          fullName: `Notif Cand ${i}`,
          phone: cand.phone,
          email: `${testPrefix}-c${i}@example.com`,
        },
      });
    }
    await waitUntil(async () => {
      const synced = await notifDb.contactDirectory.count({
        where: { userId: { in: candidates.map((c) => c.userId) } },
      });
      return synced === 6;
    });

    // Configure SMS simulator: 4 req/s back-pressure + silent drop for index 2's phone
    // AND put DEPT-PWD endpoint DOWN (503 outage simulation)
    await fetch(`${GW}/api/sim/faults`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({
        sms: { rateLimitPerSec: 4, silentDropRate: 0, dropRecipients: [candidates[2].phone] },
        whatsapp: { receiptDelayMs: 60 },
        departments: { 'DEPT-PWD': { down: true } },
      }),
    });
    const traceV1 = 'trc_notif_v1_pub';
    const traceV2 = 'trc_notif_v2_corr';

    // Publish v1 shape result.published event
    await broker.publishEvent({
      eventId: 'evt-notif-v1-rev1',
      eventType: EventTypes.RESULT_PUBLISHED,
      version: 1,
      traceId: traceV1,
      occurredAt: new Date(Date.now() - 5000).toISOString(),
      producer: 'scoring-service',
      aggregateId: examId,
      payload: {
        examId,
        revision: 1,
        entries: candidates.map((c, idx) => ({
          applicationId: `app-nr-${idx}`,
          userId: c.userId,
          rank: idx + 1,
          normalisedMarks: 120 - idx * 5,
        })),
      },
    });

    // Wait for all 6 candidates to receive at least one notification (5 DELIVERED SMS, 1 DROPPED_FALLBACK -> WHATSAPP DELIVERED)
    await waitUntil(async () => {
      const deliveredOrFallback = await notifDb.notificationDispatch.findMany({
        where: { recipientId: { in: candidates.map((c) => c.userId) } },
      });
      const doneCount = candidates.filter((c) =>
        deliveredOrFallback.some(
          (d) =>
            d.recipientId === c.userId &&
            d.referenceKey === `${examId}:rev1` &&
            d.status === 'DELIVERED'
        )
      ).length;
      return doneCount === 6;
    });

    // Invariant 9: no candidate received duplicates on the same channel
    for (const c of candidates) {
      const rows = await notifDb.notificationDispatch.findMany({
        where: { recipientId: c.userId, referenceKey: `${examId}:rev1` },
      });
      const smsRows = rows.filter((r) => r.channel === 'SMS');
      const waRows = rows.filter((r) => r.channel === 'WHATSAPP');
      assert.equal(smsRows.length, 1);
      assert.ok(waRows.length <= 1);
      if (c.phone === candidates[2].phone) {
        assert.equal(smsRows[0].status, 'DROPPED_FALLBACK');
        assert.equal(waRows.length, 1);
        assert.equal(waRows[0].status, 'DELIVERED');
      } else {
        assert.equal(smsRows[0].status, 'DELIVERED');
        assert.equal(waRows.length, 0);
      }
    }

    // Department webhook tried while down (503) and is still QUEUED cleanly (not lost!)
    const deptWhileDown = await notifDb.departmentDelivery.findFirst({
      where: { deptId: 'DEPT-PWD', examId, revision: 1 },
    });
    assert.ok(deptWhileDown);
    assert.notEqual(deptWhileDown.status, 'DELIVERED');

    // Now publish v2 shape result.corrected side-by-side (Scenario 17) AND bring DEPT-PWD back online!
    await broker.publishEvent({
      eventId: 'evt-notif-v2-rev2',
      eventType: EventTypes.RESULT_CORRECTED,
      version: 2,
      traceId: traceV2,
      occurredAt: new Date().toISOString(),
      producer: 'scoring-service',
      aggregateId: examId,
      payload: {
        examId,
        revision: 2,
        normalisationVersion: 2,
        reason: 'Scenario 14 + 17 v2 correction',
        publishedAt: new Date().toISOString(),
        summary: { totalRanked: candidates.length },
        entries: candidates.map((c, idx) => ({
          applicationId: `app-nr-${idx}`,
          userId: c.userId,
          rank: candidates.length - idx,
          rawMarks: 110 + idx,
          normalisedMarks: 100 + idx * 4,
          wrongCount: idx,
          dob: `2000-01-0${idx + 1}`,
          previousMarks: 120 - idx * 5,
          previousRank: idx + 1,
          departmentTags: ['DEPT-PWD'],
        })),
      },
    });

    await fetch(`${GW}/api/sim/faults`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({ departments: { 'DEPT-PWD': { down: false } } }),
    });

    // Both Rev 1 (which failed during outage) and Rev 2 now deliver signed HMAC webhooks!
    await waitUntil(async () => {
      const delivered = await notifDb.departmentDelivery.count({
        where: { deptId: 'DEPT-PWD', examId, status: 'DELIVERED' },
      });
      return delivered === 2;
    });

    const simInbox = await fetch(`${GW}/api/sim/departments/DEPT-PWD/deliveries`, {
      headers: { authorization: `Bearer ${admin.token}` },
    }).then((r) => r.json() as Promise<any>);
    assert.equal(simInbox.deliveries.length, 2);
    assert.ok(simInbox.deliveries.every((d: any) => d.verified === true));

    // Scenario 12: Read model serves Rev 2 cleanly even with SCORING SERVICE COMPLETELY STOPPED (not running at all in this test!)
    const readMine = await fetch(`${GW}/api/read/results/mine?examId=${examId}`, {
      headers: { authorization: `Bearer ${candidates[0].token}` },
    }).then((r) => r.json() as Promise<any>);
    assert.equal(readMine.source, 'read-model');
    assert.equal(readMine.results[0].revision, 2);
    assert.equal(readMine.results[0].rank, 6);

    const meritBefore = await fetch(`${GW}/api/read/merit/${examId}`, {
      headers: { authorization: `Bearer ${admin.token}` },
    }).then((r) => r.json() as Promise<any>);
    assert.equal(meritBefore.entries.length, 6);
    const originalChecksum = meritBefore.checksum;

    // Scenario 18: Delete the merit list directly, rebuild from ReadEventLog history, verify exact checksum!
    await readDb.readMeritEntry.deleteMany({ where: { examId } });
    assert.equal(await readDb.readMeritEntry.count({ where: { examId } }), 0);

    const rebuilt = await fetch(`${GW}/api/read/merit/${examId}/rebuild`, {
      method: 'POST',
      headers: { authorization: `Bearer ${admin.token}` },
    }).then((r) => r.json() as Promise<any>);
    assert.equal(rebuilt.replayedEvents, 2);
    assert.equal(rebuilt.checksum, originalChecksum);

    // Distributed Trace Lookup check
    const traceRes = await fetch(`${GW}/api/read/trace/${traceV2}`, {
      headers: { authorization: `Bearer ${admin.token}` },
    }).then((r) => r.json() as Promise<any>);
    assert.equal(traceRes.count, 1);
    assert.equal(traceRes.events[0].eventType, EventTypes.RESULT_CORRECTED);
  });
});
