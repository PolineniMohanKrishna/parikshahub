import crypto from 'crypto';

export interface EngineCentre {
  id: string;
  name: string;
  district: string;
  totalCapacity: number;
  groundFloorCapacity: number;
}

export interface EngineShift {
  id: string;
  day: number;
  shiftOrder: number;
}

export interface EngineCandidate {
  applicationId: string;
  userId: string;
  districtPref1: string;
  districtPref2: string;
  districtPref3: string;
  needsGroundFloor: boolean;
  needsScribe: boolean;
  appliedAt: Date;
}

export interface ExistingSeat {
  applicationId: string;
  centreId: string;
  shiftId: string;
  seatNumber: number;
}

export interface PlannedAssignment {
  applicationId: string;
  userId: string;
  centreId: string;
  shiftId: string;
  seatNumber: number;
  isGroundFloor: boolean;
  hasScribe: boolean;
}

export interface AllocationPlanResult {
  assignments: PlannedAssignment[];
  unallocated: string[];
  checksum: string;
}

/**
 * Deterministically assigns centres, shifts, and seats without overfill (Invariants 2 & 3).
 * Preserves any caller-supplied `existingSeats`, places ground-floor accessibility needs first,
 * rotates across shifts evenly, and emits a SHA-256 fingerprint for reproducibility checks.
 */
export function computeDeterministicAllocations(params: {
  candidates: EngineCandidate[];
  centres: EngineCentre[];
  shifts: EngineShift[];
  existingSeats?: ExistingSeat[];
}): AllocationPlanResult {
  const sortedCentres = [...params.centres].sort((a, b) => a.id.localeCompare(b.id));
  const sortedShifts = [...params.shifts].sort(
    (a, b) => a.day - b.day || a.shiftOrder - b.shiftOrder || a.id.localeCompare(b.id)
  );

  if (sortedCentres.length === 0 || sortedShifts.length === 0) {
    return {
      assignments: [],
      unallocated: params.candidates.map((c) => c.applicationId),
      checksum: crypto.createHash('sha256').update('empty').digest('hex'),
    };
  }

  // Group centres by district (sorted deterministically)
  const centresByDistrict = new Map<string, EngineCentre[]>();
  for (const c of sortedCentres) {
    const list = centresByDistrict.get(c.district) || [];
    list.push(c);
    centresByDistrict.set(c.district, list);
  }
  const allDistricts = [...centresByDistrict.keys()].sort();

  // Track occupied seats per (centreId, shiftId)
  const occupied = new Map<string, Set<number>>();
  const slotKey = (centreId: string, shiftId: string) => `${centreId}::${shiftId}`;
  const getUsed = (centreId: string, shiftId: string): Set<number> => {
    const k = slotKey(centreId, shiftId);
    let set = occupied.get(k);
    if (!set) {
      set = new Set<number>();
      occupied.set(k, set);
    }
    return set;
  };

  // Pre-seed seats that already belong to unaffected allocations (e.g. partial runs or centre cancellation)
  const alreadyAllocatedApps = new Set<string>();
  for (const seat of params.existingSeats || []) {
    alreadyAllocatedApps.add(seat.applicationId);
    getUsed(seat.centreId, seat.shiftId).add(seat.seatNumber);
  }

  // Sort strictly by application timestamp, then UUID tie-break, so repeated runs produce identical seating
  const pending = params.candidates.filter((c) => !alreadyAllocatedApps.has(c.applicationId));
  const byTimeAndId = (a: EngineCandidate, b: EngineCandidate) =>
    a.appliedAt.getTime() - b.appliedAt.getTime() || a.applicationId.localeCompare(b.applicationId);

  // Two deterministic passes: accessibility ground-floor candidates first so upper-floor demand never displaces them
  const gfCandidates = pending.filter((c) => c.needsGroundFloor).sort(byTimeAndId);
  const stdCandidates = pending.filter((c) => !c.needsGroundFloor).sort(byTimeAndId);
  const ordered = [...gfCandidates, ...stdCandidates];

  function tryPickSeat(centre: EngineCentre, shiftId: string, requireGroundFloor: boolean): number | null {
    const used = getUsed(centre.id, shiftId);
    if (used.size >= centre.totalCapacity) return null;

    if (requireGroundFloor) {
      for (let s = 1; s <= centre.groundFloorCapacity; s++) {
        if (!used.has(s)) {
          used.add(s);
          return s;
        }
      }
      return null;
    }

    // Standard candidate: prefer upper floor first, then spill to unused ground floor if needed
    for (let s = centre.groundFloorCapacity + 1; s <= centre.totalCapacity; s++) {
      if (!used.has(s)) {
        used.add(s);
        return s;
      }
    }
    for (let s = 1; s <= centre.groundFloorCapacity; s++) {
      if (!used.has(s)) {
        used.add(s);
        return s;
      }
    }
    return null;
  }

  const assignments: PlannedAssignment[] = [];
  const unallocated: string[] = [];

  for (let idx = 0; idx < ordered.length; idx++) {
    const cand = ordered[idx];
    // Try declared preferences (1 -> 2 -> 3) first; fall back across other active districts only if all 3 are full
    const prefOrder = [cand.districtPref1, cand.districtPref2, cand.districtPref3];
    const seenDistricts = new Set<string>();
    const candidateDistricts: string[] = [];
    for (const d of [...prefOrder, ...allDistricts]) {
      if (!seenDistricts.has(d)) {
        seenDistricts.add(d);
        candidateDistricts.push(d);
      }
    }

    let placed = false;
    // Rotate starting shift across candidates so traffic spreads evenly instead of packing shift 1
    const shiftStart = idx % sortedShifts.length;

    outer: for (const district of candidateDistricts) {
      const districtCentres = centresByDistrict.get(district) || [];
      for (let sOff = 0; sOff < sortedShifts.length; sOff++) {
        const shift = sortedShifts[(shiftStart + sOff) % sortedShifts.length];
        for (const centre of districtCentres) {
          const seatNumber = tryPickSeat(centre, shift.id, cand.needsGroundFloor);
          if (seatNumber !== null) {
            assignments.push({
              applicationId: cand.applicationId,
              userId: cand.userId,
              centreId: centre.id,
              shiftId: shift.id,
              seatNumber,
              isGroundFloor: seatNumber <= centre.groundFloorCapacity,
              hasScribe: cand.needsScribe,
            });
            placed = true;
            break outer;
          }
        }
      }
    }

    if (!placed) {
      unallocated.push(cand.applicationId);
    }
  }

  // Canonical SHA-256 fingerprint proves repeated runs on identical inputs yield bit-for-bit identical seatings
  const canonical = assignments
    .map((a) => `${a.applicationId}:${a.centreId}:${a.shiftId}:${a.seatNumber}`)
    .sort()
    .join('|');
  const checksum = crypto.createHash('sha256').update(canonical).digest('hex');

  return { assignments, unallocated, checksum };
}
