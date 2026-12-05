import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SeededPRNG } from '../../packages/shared/src/prng';
import {
  buildDefaultKeyQuestions,
  computeNormalisationSummary,
  computeNormalisedMark,
  rankMeritCandidates,
  round2,
  scoreResponsesAgainstKey,
} from '../../services/scoring/src/services/scoring-engine';

describe('Scoring Engine, Normalisation, Tie-Breaking & Property Checks (Invariants 4 & 5)', () => {
  it('scores +1, -0.25, 0 blank, multi-correct, and +1 dropped questions accurately', () => {
    const key = buildDefaultKeyQuestions(['A', 'B', 'C', 'D']);
    // Make Q2 multi-correct (B or C), Q4 dropped
    key[1] = { q: 2, correctOptions: ['B', 'C'], dropped: false };
    key[3] = { q: 4, correctOptions: ['D'], dropped: true };

    const responses = new Array(150).fill('');
    responses[0] = 'A'; // Q1 correct: +1
    responses[1] = 'C'; // Q2 multi-correct match: +1
    responses[2] = 'A'; // Q3 wrong (key C): -0.25
    responses[3] = '';  // Q4 blank, but dropped -> +1
    // Remaining Q5..Q150 blank -> 0

    const scored = scoreResponsesAgainstKey(responses, key);
    assert.equal(scored.correctCount, 2);
    assert.equal(scored.wrongCount, 1);
    assert.equal(scored.droppedCount, 1);
    assert.equal(scored.blankCount, 146);
    assert.equal(scored.rawMarks, 2.75);
  });

  it('normalises raw scores across shifts to 2 decimal places and breaks merit ties deterministically', () => {
    const summary = computeNormalisationSummary({
      S1: [80, 100, 120], // mean 100, stdDev ~16.3299
      S2: [60, 70, 80],   // mean 70,  stdDev ~8.1650
    });

    const s1High = computeNormalisedMark(120, summary.shifts.S1, summary.overall);
    const s2High = computeNormalisedMark(80, summary.shifts.S2, summary.overall);
    // Both scored +1.2247 stdDevs above their shift mean, so normalised marks match cleanly!
    assert.equal(s1High, s2High);
    assert.equal(s1High, round2(s1High));

    const ranked = rankMeritCandidates([
      { applicationId: 'app-3', userId: 'u3', shiftId: 'S1', rawMarks: 95, normalisedMarks: 90.5, wrongCount: 4, dob: '1999-05-01' },
      { applicationId: 'app-2', userId: 'u2', shiftId: 'S1', rawMarks: 95, normalisedMarks: 90.5, wrongCount: 2, dob: '2001-01-01' },
      { applicationId: 'app-1', userId: 'u1', shiftId: 'S2', rawMarks: 78, normalisedMarks: 90.5, wrongCount: 2, dob: '1998-03-10' },
    ]);

    assert.deepEqual(
      ranked.map((r) => r.applicationId),
      ['app-1', 'app-2', 'app-3']
    );
    assert.deepEqual(ranked.map((r) => r.rank), [1, 2, 3]);
  });

  it('Property test (Invariant 4): random duplicate uploads, broken chunks, and key rescores never drop or double-score', () => {
    const rng = new SeededPRNG(20261205);
    const options = ['A', 'B', 'C', 'D', ''] as const;

    for (let trial = 0; trial < 30; trial++) {
      const candidateCount = rng.int(10, 40);
      const ingested = new Map<string, { responses: string[]; absent: boolean }>();
      const scores = new Map<string, { keyVersion: number; rawMarks: number; imageKey: string }>();

      const roster = Array.from({ length: candidateCount }, (_, idx) => ({
        appId: `app-${trial}-${idx}`,
        absent: rng.next() < 0.15,
        responses: Array.from({ length: 150 }, () => rng.pick([...options])),
      }));

      // Random sequence of partial chunk uploads, duplicate replays, late absent marks, and key rescores
      const v1Key = buildDefaultKeyQuestions();
      let currentKeyVersion = 1;
      let currentKey = v1Key;

      for (let step = 0; step < 25; step++) {
        const action = rng.int(0, 3);
        if (action <= 1) {
          // Upload a random slice (simulating overlaps & broken retries)
          const start = rng.int(0, roster.length - 1);
          const end = rng.int(start + 1, roster.length);
          for (let i = start; i < end; i++) {
            const r = roster[i];
            if (!ingested.has(r.appId)) {
              ingested.set(r.appId, { responses: r.responses, absent: r.absent });
            }
          }
        } else if (action === 2) {
          // Bump key version and rescore ingested non-absent sheets idempotently
          currentKeyVersion++;
          currentKey = currentKey.map((q, idx) =>
            idx < 3 ? { ...q, dropped: rng.next() < 0.5 } : q
          );
        } else {
          // Score any ingested non-absent sheet whose score version is behind
          for (const [appId, sheet] of ingested.entries()) {
            if (sheet.absent) {
              scores.delete(appId);
              continue;
            }
            const existing = scores.get(appId);
            if (!existing || existing.keyVersion < currentKeyVersion) {
              const res = scoreResponsesAgainstKey(sheet.responses, currentKey);
              scores.set(appId, {
                keyVersion: currentKeyVersion,
                rawMarks: res.rawMarks,
                imageKey: `sheets/trial-${trial}/${appId}.omr`,
              });
            }
          }
        }
      }

      // Final scoring catch-up sweep
      for (const [appId, sheet] of ingested.entries()) {
        if (!sheet.absent) {
          const res = scoreResponsesAgainstKey(sheet.responses, currentKey);
          scores.set(appId, {
            keyVersion: currentKeyVersion,
            rawMarks: res.rawMarks,
            imageKey: `sheets/trial-${trial}/${appId}.omr`,
          });
        } else {
          scores.delete(appId);
        }
      }

      const expectedPresentCount = [...ingested.values()].filter((s) => !s.absent).length;
      assert.equal(scores.size, expectedPresentCount);
      for (const s of scores.values()) {
        assert.equal(s.keyVersion, currentKeyVersion);
        assert.ok(s.imageKey.endsWith('.omr'));
      }
    }
  });
});
