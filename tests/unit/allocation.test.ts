import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SeededPRNG } from '../../packages/shared/src/prng';
import {
  computeDeterministicAllocations,
  EngineCandidate,
  EngineCentre,
  EngineShift,
} from '../../services/allocation/src/services/allocation-engine';

describe('Deterministic Allocation Engine & Property Tests (Invariants 2 & 3)', () => {
  const shifts: EngineShift[] = [
    { id: 'S1', day: 1, shiftOrder: 1 },
    { id: 'S2', day: 1, shiftOrder: 2 },
    { id: 'S3', day: 2, shiftOrder: 1 },
  ];

  it('Scenario 2: allocates 9,000 candidates deterministically without overfill and satisfies ground-floor needs', () => {
    const rng = new SeededPRNG('scenario-2-scale');
    const districts = Array.from({ length: 30 }, (_, i) => `D${String(i + 1).padStart(2, '0')}`);

    const centres: EngineCentre[] = districts.map((d, i) => ({
      id: `CTR-${d}`,
      name: `Centre ${d}`,
      district: d,
      totalCapacity: 150,
      groundFloorCapacity: 30,
    }));
    // 30 centres * 3 shifts * 150 capacity = 13,500 seats for 9,000 candidates

    const candidates: EngineCandidate[] = Array.from({ length: 9000 }, (_, i) => {
      const p1 = rng.pick(districts);
      const p2 = rng.pick(districts);
      const p3 = rng.pick(districts);
      return {
        applicationId: `app-${String(i).padStart(5, '0')}`,
        userId: `usr-${i}`,
        districtPref1: p1,
        districtPref2: p2,
        districtPref3: p3,
        needsGroundFloor: i % 20 === 0, // 450 accessibility candidates
        needsScribe: i % 40 === 0,
        appliedAt: new Date(1700000000000 + rng.int(0, 1000000)),
      };
    });

    const run1 = computeDeterministicAllocations({ candidates, centres, shifts });
    // Shuffle input order and re-run to verify input-order independence & determinism
    const reversed = [...candidates].reverse();
    const run2 = computeDeterministicAllocations({ candidates: reversed, centres, shifts });

    assert.equal(run1.assignments.length, 9000);
    assert.equal(run1.unallocated.length, 0);
    assert.equal(run1.checksum, run2.checksum);
    assert.deepEqual(run1.assignments, run2.assignments);

    // Verify Invariant 2 (no centre+shift overfilled) and accessibility needs met
    const counts = new Map<string, number>();
    const seenApps = new Set<string>();
    const centreMap = new Map(centres.map((c) => [c.id, c]));
    const candMap = new Map(candidates.map((c) => [c.applicationId, c]));

    for (const a of run1.assignments) {
      assert.equal(seenApps.has(a.applicationId), false, 'Each candidate holds exactly one seat');
      seenApps.add(a.applicationId);

      const key = `${a.centreId}::${a.shiftId}`;
      counts.set(key, (counts.get(key) || 0) + 1);
      const ctr = centreMap.get(a.centreId)!;
      assert.ok(counts.get(key)! <= ctr.totalCapacity, `Overfill on ${key}`);

      const cand = candMap.get(a.applicationId)!;
      if (cand.needsGroundFloor) {
        assert.equal(a.isGroundFloor, true, 'Ground-floor requirement violated');
        assert.ok(a.seatNumber <= ctr.groundFloorCapacity);
      }
    }
  });

  it('Property test: Invariants 2 & 3 hold across 40 randomized allocation sequences', () => {
    const rng = new SeededPRNG('prop-invariants-2-3');

    for (let trial = 0; trial < 40; trial++) {
      const numCentres = rng.int(3, 12);
      const districts = ['D01', 'D02', 'D03', 'D04', 'D05'];
      const centres: EngineCentre[] = Array.from({ length: numCentres }, (_, c) => {
        const cap = rng.int(10, 40);
        const gf = rng.int(2, Math.max(2, Math.floor(cap / 2)));
        return {
          id: `C-${trial}-${c}`,
          name: `Centre ${c}`,
          district: rng.pick(districts),
          totalCapacity: cap,
          groundFloorCapacity: gf,
        };
      });

      const numCandidates = rng.int(20, 120);
      const candidates: EngineCandidate[] = Array.from({ length: numCandidates }, (_, k) => ({
        applicationId: `A-${trial}-${k}`,
        userId: `U-${trial}-${k}`,
        districtPref1: rng.pick(districts),
        districtPref2: rng.pick(districts),
        districtPref3: rng.pick(districts),
        needsGroundFloor: rng.next() < 0.15,
        needsScribe: rng.next() < 0.08,
        appliedAt: new Date(1700000000000 + rng.int(0, 50000)),
      }));

      const resA = computeDeterministicAllocations({ candidates, centres, shifts });
      const resB = computeDeterministicAllocations({
        candidates: [...candidates].reverse(),
        centres: [...centres].reverse(),
        shifts,
      });

      assert.equal(resA.checksum, resB.checksum, `Determinism failed on trial ${trial}`);

      const slotUsage = new Map<string, Set<number>>();
      const centreById = new Map(centres.map((c) => [c.id, c]));
      const candById = new Map(candidates.map((c) => [c.applicationId, c]));
      const allocatedSet = new Set<string>();

      for (const a of resA.assignments) {
        assert.equal(allocatedSet.has(a.applicationId), false);
        allocatedSet.add(a.applicationId);

        const ctr = centreById.get(a.centreId)!;
        const slot = `${a.centreId}::${a.shiftId}`;
        const seats = slotUsage.get(slot) || new Set<number>();
        assert.equal(seats.has(a.seatNumber), false, `Duplicate seat ${a.seatNumber} on ${slot}`);
        seats.add(a.seatNumber);
        slotUsage.set(slot, seats);

        assert.ok(seats.size <= ctr.totalCapacity, `Centre ${ctr.id} overfilled`);
        if (candById.get(a.applicationId)!.needsGroundFloor) {
          assert.equal(a.isGroundFloor, true);
        }
      }
    }
  });
});
