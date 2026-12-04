import crypto from 'crypto';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://postgres@localhost:5432/parikshahub';
process.env.JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
} from '../../packages/shared/src/index';

describe('Auth Utilities', () => {
  it('hashes and verifies passwords with scrypt timing-safe comparison', () => {
    const hash = hashPassword('SecretPass123!');
    assert.equal(verifyPassword('SecretPass123!', hash), true);
    assert.equal(verifyPassword('WrongPass', hash), false);
  });

  it('signs and verifies JWT claims including role', () => {
    const token = signToken({ sub: 'u1', email: 'a@b.com', role: 'ADMIN' });
    const claims = verifyToken(token);
    assert.equal(claims.sub, 'u1');
    assert.equal(claims.email, 'a@b.com');
    assert.equal(claims.role, 'ADMIN');
  });
});
