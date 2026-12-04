import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApplicationsService } from '../../services/applications/src/app';
import { getApplicationsDb } from '../../services/applications/src/db';

describe('Auth API: Registration, Login, /auth/me, and Logout', () => {
  let stopApp: () => Promise<void>;
  let baseUrl = '';
  const db = getApplicationsDb();

  before(async () => {
    await db.user.deleteMany({
      where: { email: { in: ['cand1@example.com', 'admin1@pariksha.gov'] } },
    });
    const svc = await startApplicationsService(4211);
    stopApp = svc.stop;
    baseUrl = `http://localhost:${svc.port}`;
  });

  after(async () => {
    await db.user.deleteMany({
      where: { email: { in: ['cand1@example.com', 'admin1@pariksha.gov'] } },
    });
    await stopApp?.();
    await db.$disconnect();
  });

  it('registers a candidate, rejects duplicate email, logs in, and returns profile via /auth/me', async () => {
    const regRes = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'cand1@example.com',
        password: 'password123',
        fullName: 'Asha Devi',
        phone: '9999900002',
        dob: '2001-05-14',
      }),
    });
    assert.equal(regRes.status, 201);
    const regBody = (await regRes.json()) as any;
    assert.ok(regBody.token);
    assert.equal(regBody.user.role, 'CANDIDATE');

    const dupRes = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'cand1@example.com',
        password: 'password123',
        fullName: 'Asha Devi',
        phone: '9999900002',
        dob: '2001-05-14',
      }),
    });
    assert.equal(dupRes.status, 409);

    const badLogin = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'cand1@example.com', password: 'wrong' }),
    });
    assert.equal(badLogin.status, 401);

    const loginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'cand1@example.com', password: 'password123' }),
    });
    assert.equal(loginRes.status, 200);
    const loginBody = (await loginRes.json()) as any;
    assert.ok(loginBody.token);

    const unauthMe = await fetch(`${baseUrl}/auth/me`);
    assert.equal(unauthMe.status, 401);

    const meRes = await fetch(`${baseUrl}/auth/me`, {
      headers: { authorization: `Bearer ${loginBody.token}` },
    });
    assert.equal(meRes.status, 200);
    const meBody = (await meRes.json()) as any;
    assert.equal(meBody.user.email, 'cand1@example.com');
    assert.equal(meBody.user.fullName, 'Asha Devi');

    const logoutRes = await fetch(`${baseUrl}/auth/logout`, {
      method: 'POST',
      headers: { authorization: `Bearer ${loginBody.token}` },
    });
    assert.equal(logoutRes.status, 200);

    const meAfterLogout = await fetch(`${baseUrl}/auth/me`, {
      headers: { authorization: `Bearer ${loginBody.token}` },
    });
    assert.equal(meAfterLogout.status, 401);
  });
});
