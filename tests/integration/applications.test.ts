import crypto from 'crypto';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://postgres@localhost:5432/parikshahub';
process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApplicationsService } from '../../services/applications/src/app';
import { getApplicationsDb } from '../../services/applications/src/db';

describe('Exams, Applications, Photo Storage, and Privacy (Invariant 10)', () => {
  let stopApp: () => Promise<void>;
  let baseUrl = '';
  const db = getApplicationsDb();

  before(async () => {
    await db.application.deleteMany();
    await db.exam.deleteMany();
    await db.user.deleteMany({
      where: { email: { in: ['admin-app@pariksha.gov', 'asha-app@example.com', 'ravi-app@example.com'] } },
    });
    const svc = await startApplicationsService(4212);
    stopApp = svc.stop;
    baseUrl = `http://localhost:${svc.port}`;
  });

  after(async () => {
    await db.application.deleteMany();
    await db.exam.deleteMany();
    await db.user.deleteMany({
      where: { email: { in: ['admin-app@pariksha.gov', 'asha-app@example.com', 'ravi-app@example.com'] } },
    });
    await stopApp?.();
    await db.$disconnect();
  });

  it('creates exam as ADMIN, submits application with photo, updates photo, and blocks cross-candidate access', async () => {
    const admin = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'admin-app@pariksha.gov',
        password: 'password123',
        fullName: 'Exam Controller',
        phone: '9999900010',
        dob: '1980-01-01',
        role: 'ADMIN',
      }),
    }).then((r) => r.json() as Promise<any>);

    const candA = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'asha-app@example.com',
        password: 'password123',
        fullName: 'Asha Devi',
        phone: '9999900011',
        dob: '2001-05-14',
      }),
    }).then((r) => r.json() as Promise<any>);

    const candB = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'ravi-app@example.com',
        password: 'password123',
        fullName: 'Ravi Kumar',
        phone: '9999900012',
        dob: '2000-03-20',
      }),
    }).then((r) => r.json() as Promise<any>);

    // Candidate cannot create an exam
    const candExamRes = await fetch(`${baseUrl}/exams`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${candA.token}` },
      body: JSON.stringify({ title: 'Unauthorized Exam', feeAmount: 500 }),
    });
    assert.equal(candExamRes.status, 403);

    // Admin creates exam
    const examRes = await fetch(`${baseUrl}/exams`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({ title: 'Saptagiri State Exam 2026', feeAmount: 500 }),
    });
    assert.equal(examRes.status, 201);
    const { exam } = (await examRes.json()) as any;

    // Districts endpoint returns 30 Saptagiri State districts
    const distRes = await fetch(`${baseUrl}/exams/districts`).then((r) => r.json() as Promise<any>);
    assert.equal(distRes.districts.length, 30);
    assert.equal(distRes.districts[0].code, 'D01');

    // Admin cannot apply for an exam (CANDIDATE only)
    const adminApply = await fetch(`${baseUrl}/applications`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${admin.token}` },
      body: JSON.stringify({
        examId: exam.id,
        districtPref1: 'D01',
        districtPref2: 'D02',
        districtPref3: 'D03',
      }),
    });
    assert.equal(adminApply.status, 403);

    // Duplicate district preferences rejected with 400
    const badPrefApply = await fetch(`${baseUrl}/applications`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${candA.token}` },
      body: JSON.stringify({
        examId: exam.id,
        districtPref1: 'D01',
        districtPref2: 'D01',
        districtPref3: 'D03',
      }),
    });
    assert.equal(badPrefApply.status, 400);

    // Candidate A submits application with fee waiver and photo
    const photoV1 = Buffer.from('fake-png-v1').toString('base64');
    const applyRes = await fetch(`${baseUrl}/applications`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${candA.token}` },
      body: JSON.stringify({
        examId: exam.id,
        districtPref1: 'D01',
        districtPref2: 'D02',
        districtPref3: 'D03',
        needsGroundFloor: true,
        needsScribe: false,
        feeWaiver: true,
        photoBase64: photoV1,
      }),
    });
    assert.equal(applyRes.status, 201);
    const { application } = (await applyRes.json()) as any;
    assert.equal(application.status, 'SUBMITTED');
    assert.equal(application.photoVersion, 1);

    // Duplicate application rejected with 409
    const dupApply = await fetch(`${baseUrl}/applications`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${candA.token}` },
      body: JSON.stringify({
        examId: exam.id,
        districtPref1: 'D01',
        districtPref2: 'D02',
        districtPref3: 'D03',
      }),
    });
    assert.equal(dupApply.status, 409);

    // Invariant 10: Candidate B cannot read Candidate A's application or photo
    const otherApp = await fetch(`${baseUrl}/applications/${application.id}`, {
      headers: { authorization: `Bearer ${candB.token}` },
    });
    assert.equal(otherApp.status, 403);

    const otherPhoto = await fetch(`${baseUrl}/applications/${application.id}/photo`, {
      headers: { authorization: `Bearer ${candB.token}` },
    });
    assert.equal(otherPhoto.status, 403);

    // Candidate A can read their own photo and update it
    const photoRes = await fetch(`${baseUrl}/applications/${application.id}/photo`, {
      headers: { authorization: `Bearer ${candA.token}` },
    });
    assert.equal(photoRes.status, 200);
    assert.equal(Buffer.from(await photoRes.arrayBuffer()).toString(), 'fake-png-v1');

    const photoV2 = Buffer.from('fake-png-v2').toString('base64');
    const patchRes = await fetch(`${baseUrl}/applications/${application.id}/photo`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${candA.token}` },
      body: JSON.stringify({ photoBase64: photoV2 }),
    });
    assert.equal(patchRes.status, 200);
    const patched = (await patchRes.json()) as any;
    assert.equal(patched.application.photoVersion, 2);
  });
});
