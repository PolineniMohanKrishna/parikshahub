import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SeededPRNG } from '../../packages/shared/src/prng';

describe('Seeded PRNG', () => {
  it('produces identical sequences from identical seeds', () => {
    const a = new SeededPRNG('pariksha-seed');
    const b = new SeededPRNG('pariksha-seed');
    const seqA = Array.from({ length: 12 }, () => a.int(1, 1000));
    const seqB = Array.from({ length: 12 }, () => b.int(1, 1000));
    assert.deepEqual(seqA, seqB);
  });
});
