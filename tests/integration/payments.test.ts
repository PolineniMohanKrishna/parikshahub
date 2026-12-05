import crypto from 'crypto';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://postgres@localhost:5432/parikshahub';
process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
process.env.BROKER_NAMESPACE = 'itest_pay_';

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { getApplicationsDb } from '../../services/applications/src/db';
import { startApplicationsService } from '../../services/applications/src/app';
import { startSimulatorsService } from '../../services/simulators/src/app';
import { startGatewayService } from '../../services/gateway/src/app';
import { closeInfraPool } from '../../packages/shared/src/pg-pool';

process.env.APPLICATIONS_PORT = '4221';
process.env.SIMULATORS_PORT = '4226';
process.env.GATEWAY_PORT = '4220';
process.env.APPLICATIONS_URL = 'http://localhost:4221';
process.env.SIMULATORS_URL = 'http://localhost:4226';
process.env.GATEWAY_URL = 'http://localhost:4220';

const GW = 'http://localhost:4220';

describe('Payments, Gateway Faults (Scenario 1), Reconciliation, and Refunds (Invariant 1)', () => {
  let stopApps: () => Promise<void>;
  let stopSim: () => Promise<void>;
  let stopGw: () => Promise<void>;
  const db = getApplicationsDb();
  const testEmails = ['pay-admin@pariksha.gov', 'pay-cand1@example.com', 'pay-cand2@example.com'];
  const examTitle = 'Scenario 1 Exam (PayTest)';

  async function cleanupTestData() {
    const users = await db.user.findMany({ where: { email: { in: testEmails } }, select: { id: true } });
    const userIds = users.map((u) => u.id);
    if (userIds.length > 0) {
      const apps = await db.application.findMany({ where: { userId: { in: userIds } }, select: { id: true } });
      const appIds = apps.map((a) => a.id);
      if (appIds.length > 0) {
        await db.outboxEvent.deleteMany({ where: { aggregateId: { in: appIds } } });
      }
      await db.payment.deleteMany({ where: { userId: { in: userIds } } });
      await db.application.deleteMany({ where: { userId: { in: userIds } } });
    }
    await db.exam.deleteMany({ where: { title: examTitle } });
    await db.user.deleteMany({ where: { email: { in: testEmails } } });
  }

  before(async () => {
    const sim = await startSimulatorsService();
    stopSim = sim.stop;
    const apps = await startApplicationsService();
    stopApps = apps.stop;
    const gw = await startGatewayService();
    stopGw = gw.stop;
    await cleanupTestData();
  });

  after(async () => {
    await cleanupTestData();
    await stopGw?.();
    await stopApps?.();
    await stopSim?.();
    await db.$disconnect();
    await closeInfraPool();
  });

  it('Scenario 1: handles gateway callback timeout + duplicate/late callbacks with exactly-once charge and submission outbox', async () => {
    const admin = await fetch(`${GW}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'pay-admin@pariksha.gov',
        password: 'password123',
        fullName: 'Controller',
        phone: '9999900021',
        dob: '1980-01-01',
        role: 'ADMIN',
      }),
    }).then((r) => r.json() as Promise<any>);

    const cand = await fetch(`${GW}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'pay-cand1@example.com',
        password: 'password123',
        fullName: 'Asha Devi',
        phone: '9999900022',
        dob: '2001-05-14',
      }),
    }).then((r) => r.json() as Promise<any>);

    const { exam } = await fetch(`${GW}/api/exams`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({ title: examTitle, feeAmount: 500 }),
    }).then((r) => r.json() as Promise<any>);

    const { application } = await fetch(`${GW}/api/applications`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cand.token}` },
      body: JSON.stringify({
        examId: exam.id,
        districtPref1: 'D01',
        districtPref2: 'D02',
        districtPref3: 'D03',
        feeWaiver: false,
      }),
    }).then((r) => r.json() as Promise<any>);
    assert.equal(application.status, 'PENDING_PAYMENT');

    const init1 = await fetch(`${GW}/api/payments/initiate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cand.token}` },
      body: JSON.stringify({ purpose: 'EXAM_FEE', referenceId: application.id }),
    }).then((r) => r.json() as Promise<any>);

    const init2 = await fetch(`${GW}/api/payments/initiate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cand.token}` },
      body: JSON.stringify({ purpose: 'EXAM_FEE', referenceId: application.id }),
    }).then((r) => r.json() as Promise<any>);
    assert.equal(init1.payment.gatewayOrderId, init2.payment.gatewayOrderId);

    // Enable timeout + 2 late duplicate callbacks
    await fetch(`${GW}/api/sim/faults`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        payment: {
          timeoutOnCallback: true,
          duplicateCallbackCount: 2,
          lateCallbackDelayMs: 80,
          callbackMismatchFail: false,
        },
      }),
    });

    const gwPay = await fetch(
      `${GW}/api/sim/payment-gateway/orders/${init1.payment.gatewayOrderId}/pay`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }
    ).then((r) => r.json() as Promise<any>);
    assert.equal(gwPay.chargeCount, 1);

    // Reconcile immediately before late callbacks arrive
    const rec = await fetch(`${GW}/api/payments/${init1.payment.id}/reconcile`, {
      method: 'POST',
      headers: { authorization: `Bearer ${cand.token}` },
    }).then((r) => r.json() as Promise<any>);
    assert.equal(rec.reconciled, true);
    assert.equal(rec.payment.status, 'PAID');

    await new Promise((r) => setTimeout(r, 250));

    // Concurrent explicit duplicate callbacks
    const [cb1, cb2] = await Promise.all([
      fetch(`${GW}/api/payments/callback`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          gatewayOrderId: init1.payment.gatewayOrderId,
          gatewayPaymentId: gwPay.gatewayPaymentId,
          status: 'PAID',
        }),
      }).then((r) => r.json() as Promise<any>),
      fetch(`${GW}/api/payments/callback`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          gatewayOrderId: init1.payment.gatewayOrderId,
          gatewayPaymentId: gwPay.gatewayPaymentId,
          status: 'PAID',
        }),
      }).then((r) => r.json() as Promise<any>),
    ]);
    assert.equal(cb1.idempotent, true);
    assert.equal(cb2.idempotent, true);

    assert.equal(await db.payment.count({ where: { referenceId: application.id } }), 1);
    assert.equal(
      await db.outboxEvent.count({ where: { aggregateId: application.id, eventType: 'application.submitted' } }),
      1
    );
  });

  it('reconciles callback/status-query disagreement and enforces once-only refund', async () => {
    const admin = await fetch(`${GW}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'pay-admin@pariksha.gov', password: 'password123' }),
    }).then((r) => r.json() as Promise<any>);

    const cand2 = await fetch(`${GW}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'pay-cand2@example.com',
        password: 'password123',
        fullName: 'Ravi Kumar',
        phone: '9999900023',
        dob: '2000-03-20',
      }),
    }).then((r) => r.json() as Promise<any>);

    const { exams } = await fetch(`${GW}/api/exams`).then((r) => r.json() as Promise<any>);
    const targetExam = exams.find((e: any) => e.title === examTitle);
    assert.ok(targetExam, 'Scenario 1 exam should exist');
    const { application } = await fetch(`${GW}/api/applications`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cand2.token}` },
      body: JSON.stringify({
        examId: targetExam.id,
        districtPref1: 'D04',
        districtPref2: 'D05',
        districtPref3: 'D06',
        feeWaiver: false,
      }),
    }).then((r) => r.json() as Promise<any>);

    const init = await fetch(`${GW}/api/payments/initiate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cand2.token}` },
      body: JSON.stringify({ purpose: 'EXAM_FEE', referenceId: application.id }),
    }).then((r) => r.json() as Promise<any>);

    // Callback reports FAILED while gateway status query returns PAID
    await fetch(`${GW}/api/sim/faults`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        payment: { timeoutOnCallback: false, duplicateCallbackCount: 1, callbackMismatchFail: true },
      }),
    });

    await fetch(`${GW}/api/sim/payment-gateway/orders/${init.payment.gatewayOrderId}/pay`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });

    const failedState = await db.payment.findUniqueOrThrow({ where: { id: init.payment.id } });
    assert.equal(failedState.status, 'FAILED');

    // Re-initiating payment instead of calling /reconcile also auto-reconciles from gateway status
    const reinit = await fetch(`${GW}/api/payments/initiate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cand2.token}` },
      body: JSON.stringify({ purpose: 'EXAM_FEE', referenceId: application.id }),
    }).then((r) => r.json() as Promise<any>);
    assert.equal(reinit.alreadyPaid, true);
    assert.equal(reinit.payment.status, 'PAID');

    // Idempotent refund can only execute once
    const ref1 = await fetch(`${GW}/api/payments/${init.payment.id}/refund`, {
      method: 'POST',
      headers: { authorization: `Bearer ${admin.token}` },
    }).then((r) => r.json() as Promise<any>);
    assert.equal(ref1.refunded, true);

    const ref2 = await fetch(`${GW}/api/payments/${init.payment.id}/refund`, {
      method: 'POST',
      headers: { authorization: `Bearer ${admin.token}` },
    }).then((r) => r.json() as Promise<any>);
    assert.equal(ref2.refunded, false);
    assert.equal(ref2.idempotent, true);

    await fetch(`${GW}/api/sim/faults/reset`, { method: 'POST' });
  });
});
