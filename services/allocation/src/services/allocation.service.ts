import {
  writeOutboxEvent,
  EventTypes,
  QueueNames,
  getBroker,
  now as clockNow,
  logInfo,
  generateId,
} from '@parikshahub/shared';
import { getAllocationDb } from '../db';
import {
  CreateCentreDto,
  CreateShiftDto,
  IngestCandidateDto,
  RunAllocationDto,
} from '../dto/allocation.dto';
import { computeDeterministicAllocations } from './allocation-engine';

const SERVICE_NAME = 'allocation-service';

export class AllocationHttpError extends Error {
  constructor(public readonly statusCode: number, message: string) {
    super(message);
    this.name = 'AllocationHttpError';
  }
}

export class AllocationService {
  private readonly db = getAllocationDb();

  async createCentre(dto: CreateCentreDto) {
    return this.db.centre.create({
      data: {
        id: dto.id || generateId('ctr'),
        name: dto.name,
        district: dto.district,
        totalCapacity: dto.totalCapacity,
        groundFloorCapacity: dto.groundFloorCapacity,
        active: true,
      },
    });
  }

  async listCentres() {
    const centres = await this.db.centre.findMany({
      orderBy: [{ district: 'asc' }, { id: 'asc' }],
      include: {
        _count: { select: { allocations: true } },
      },
    });
    return centres;
  }

  async createShift(dto: CreateShiftDto) {
    return this.db.shift.create({
      data: {
        id: dto.id || generateId('shf'),
        examId: dto.examId,
        label: dto.label,
        day: dto.day,
        shiftOrder: dto.shiftOrder,
      },
    });
  }

  async listShifts(examId?: string) {
    return this.db.shift.findMany({
      where: examId ? { examId } : undefined,
      orderBy: [{ day: 'asc' }, { shiftOrder: 'asc' }],
    });
  }

  async ingestCandidate(dto: IngestCandidateDto) {
    return this.db.candidateEligibility.upsert({
      where: { applicationId: dto.applicationId },
      create: {
        applicationId: dto.applicationId,
        userId: dto.userId,
        examId: dto.examId,
        fullName: dto.fullName,
        districtPref1: dto.districtPref1,
        districtPref2: dto.districtPref2,
        districtPref3: dto.districtPref3,
        needsGroundFloor: dto.needsGroundFloor,
        needsScribe: dto.needsScribe,
        photoKey: dto.photoKey,
        appliedAt: new Date(dto.appliedAt),
        eligible: true,
      },
      update: {
        districtPref1: dto.districtPref1,
        districtPref2: dto.districtPref2,
        districtPref3: dto.districtPref3,
        needsGroundFloor: dto.needsGroundFloor,
        needsScribe: dto.needsScribe,
        photoKey: dto.photoKey,
      },
    });
  }

  async enqueueAllocationRun(dto: RunAllocationDto, traceId: string) {
    const run = await this.db.allocationRun.create({
      data: {
        examId: dto.examId,
        status: 'QUEUED',
      },
    });
    await getBroker().enqueue(
      QueueNames.ALLOCATION_RUN,
      { runId: run.id, examId: dto.examId, resetExisting: dto.resetExisting },
      { traceId }
    );
    return run;
  }

  /** Runs full exam allocation inside a single DB transaction and writes outbox events for admit cards. */
  async executeAllocationRun(
    examId: string,
    resetExisting: boolean,
    traceId: string,
    runId?: string
  ) {
    const effectiveNow = await clockNow();

    const centres = await this.db.centre.findMany({
      where: { active: true },
      orderBy: { id: 'asc' },
    });
    const shifts = await this.db.shift.findMany({
      where: { examId },
      orderBy: [{ day: 'asc' }, { shiftOrder: 'asc' }],
    });
    const candidates = await this.db.candidateEligibility.findMany({
      where: { examId, eligible: true },
    });

    const centreMap = new Map(centres.map((c) => [c.id, c]));
    const shiftMap = new Map(shifts.map((s) => [s.id, s]));
    const candMap = new Map(candidates.map((c) => [c.applicationId, c]));

    const existingSeats = resetExisting
      ? []
      : await this.db.seatAllocation.findMany({
          where: { examId, status: 'ACTIVE' },
          select: { applicationId: true, centreId: true, shiftId: true, seatNumber: true },
        });

    const plan = computeDeterministicAllocations({
      candidates,
      centres,
      shifts,
      existingSeats,
    });

    await this.db.$transaction(async (tx) => {
      if (resetExisting) {
        await tx.seatAllocation.deleteMany({ where: { examId } });
      }

      for (const a of plan.assignments) {
        const saved = await tx.seatAllocation.upsert({
          where: { applicationId: a.applicationId },
          create: {
            examId,
            applicationId: a.applicationId,
            userId: a.userId,
            centreId: a.centreId,
            shiftId: a.shiftId,
            seatNumber: a.seatNumber,
            isGroundFloor: a.isGroundFloor,
            hasScribe: a.hasScribe,
            allocationVersion: 1,
            status: 'ACTIVE',
          },
          update: {
            centreId: a.centreId,
            shiftId: a.shiftId,
            seatNumber: a.seatNumber,
            isGroundFloor: a.isGroundFloor,
            hasScribe: a.hasScribe,
            status: 'ACTIVE',
          },
        });

        const centre = centreMap.get(a.centreId)!;
        const shift = shiftMap.get(a.shiftId)!;
        const cand = candMap.get(a.applicationId)!;

        await writeOutboxEvent(
          tx,
          {
            eventType: EventTypes.CANDIDATE_ALLOCATED,
            traceId,
            producer: SERVICE_NAME,
            aggregateId: saved.applicationId,
            payload: buildSeatEventPayload({
              examId,
              saved,
              cand,
              centre,
              shift,
            }),
          },
          effectiveNow
        );
      }

      await writeOutboxEvent(
        tx,
        {
          eventType: EventTypes.ALLOCATION_COMPLETED,
          traceId,
          producer: SERVICE_NAME,
          aggregateId: examId,
          payload: {
            examId,
            allocatedCount: plan.assignments.length,
            unallocatedCount: plan.unallocated.length,
            checksum: plan.checksum,
          },
        },
        effectiveNow
      );

      if (runId) {
        await tx.allocationRun.update({
          where: { id: runId },
          data: {
            status: 'COMPLETED',
            totalAllocated: plan.assignments.length,
            checksum: plan.checksum,
          },
        });
      } else {
        await tx.allocationRun.create({
          data: {
            examId,
            status: 'COMPLETED',
            totalAllocated: plan.assignments.length,
            checksum: plan.checksum,
          },
        });
      }
    });

    logInfo(SERVICE_NAME, traceId, 'Allocation run completed', {
      examId,
      allocated: plan.assignments.length,
      unallocated: plan.unallocated.length,
      checksum: plan.checksum,
    });
    return plan;
  }

  /** Scenario 3: Deactivates one centre and moves only its displaced candidates to spare capacity. */
  async cancelCentreAndReallocate(centreId: string, traceId: string) {
    const centre = await this.db.centre.findUnique({ where: { id: centreId } });
    if (!centre) {
      throw new AllocationHttpError(404, 'Centre not found');
    }
    if (!centre.active) {
      throw new AllocationHttpError(409, 'Centre is already cancelled');
    }

    const effectiveNow = await clockNow();
    const displacedAllocs = await this.db.seatAllocation.findMany({
      where: { centreId, status: 'ACTIVE' },
    });

    if (displacedAllocs.length === 0) {
      await this.db.centre.update({
        where: { id: centreId },
        data: { active: false, cancelledAt: effectiveNow },
      });
      return { centreId, displacedCount: 0, reallocatedCount: 0, unallocatedCount: 0 };
    }

    const examIds = [...new Set(displacedAllocs.map((a) => a.examId))];
    const activeCentres = await this.db.centre.findMany({
      where: { active: true, id: { not: centreId } },
      orderBy: { id: 'asc' },
    });
    const activeCentreMap = new Map(activeCentres.map((c) => [c.id, c]));

    let totalReallocated = 0;
    let totalUnallocated = 0;

    await this.db.$transaction(async (tx) => {
      await tx.centre.update({
        where: { id: centreId },
        data: { active: false, cancelledAt: effectiveNow },
      });

      await writeOutboxEvent(
        tx,
        {
          eventType: EventTypes.CENTRE_CANCELLED,
          traceId,
          producer: SERVICE_NAME,
          aggregateId: centreId,
          payload: { centreId, centreName: centre.name, displacedCount: displacedAllocs.length },
        },
        effectiveNow
      );

      for (const examId of examIds) {
        const examDisplaced = displacedAllocs.filter((a) => a.examId === examId);
        const displacedAppIds = examDisplaced.map((a) => a.applicationId);

        const shifts = await tx.shift.findMany({
          where: { examId },
          orderBy: [{ day: 'asc' }, { shiftOrder: 'asc' }],
        });
        const shiftMap = new Map(shifts.map((s) => [s.id, s]));

        // Preserve every unaffected candidate's seat in-place so displaced candidates only fill open seats
        const unaffectedSeats = await tx.seatAllocation.findMany({
          where: {
            examId,
            status: 'ACTIVE',
            centreId: { not: centreId },
          },
          select: { applicationId: true, centreId: true, shiftId: true, seatNumber: true },
        });

        const displacedCandidates = await tx.candidateEligibility.findMany({
          where: { applicationId: { in: displacedAppIds } },
        });
        const candMap = new Map(displacedCandidates.map((c) => [c.applicationId, c]));

        const plan = computeDeterministicAllocations({
          candidates: displacedCandidates,
          centres: activeCentres,
          shifts,
          existingSeats: unaffectedSeats,
        });

        for (const moved of plan.assignments) {
          const prev = examDisplaced.find((d) => d.applicationId === moved.applicationId)!;
          const nextVersion = prev.allocationVersion + 1;
          await tx.seatAllocation.update({
            where: { applicationId: moved.applicationId },
            data: {
              centreId: moved.centreId,
              shiftId: moved.shiftId,
              seatNumber: moved.seatNumber,
              isGroundFloor: moved.isGroundFloor,
              hasScribe: moved.hasScribe,
              allocationVersion: nextVersion,
              status: 'ACTIVE',
            },
          });

          const newCentre = activeCentreMap.get(moved.centreId)!;
          const newShift = shiftMap.get(moved.shiftId)!;
          const cand = candMap.get(moved.applicationId)!;

          await writeOutboxEvent(
            tx,
            {
              eventType: EventTypes.CANDIDATE_REALLOCATED,
              traceId,
              producer: SERVICE_NAME,
              aggregateId: moved.applicationId,
              payload: {
                previousCentreId: centreId,
                reason: 'CENTRE_CANCELLED',
                ...buildSeatEventPayload({
                  examId,
                  saved: {
                    applicationId: moved.applicationId,
                    userId: moved.userId,
                    seatNumber: moved.seatNumber,
                    isGroundFloor: moved.isGroundFloor,
                    hasScribe: moved.hasScribe,
                    allocationVersion: nextVersion,
                  },
                  cand,
                  centre: newCentre,
                  shift: newShift,
                }),
              },
            },
            effectiveNow
          );
        }

        totalReallocated += plan.assignments.length;
        totalUnallocated += plan.unallocated.length;
      }
    });

    logInfo(SERVICE_NAME, traceId, 'Cancelled centre and reallocated displaced candidates', {
      centreId,
      displacedCount: displacedAllocs.length,
      reallocatedCount: totalReallocated,
    });

    return {
      centreId,
      displacedCount: displacedAllocs.length,
      reallocatedCount: totalReallocated,
      unallocatedCount: totalUnallocated,
    };
  }

  async getExamAllocations(examId: string) {
    const [allocations, candidates] = await Promise.all([
      this.db.seatAllocation.findMany({
        where: { examId },
        include: { centre: true, shift: true },
        orderBy: [{ centreId: 'asc' }, { shiftId: 'asc' }, { seatNumber: 'asc' }],
      }),
      this.db.candidateEligibility.findMany({
        where: { examId },
        select: { applicationId: true, fullName: true },
      }),
    ]);
    const nameMap = new Map(candidates.map((c) => [c.applicationId, c.fullName]));
    return allocations.map((a) => ({
      ...a,
      candidateName: nameMap.get(a.applicationId) || a.userId,
    }));
  }

  async getRuns(examId: string) {
    return this.db.allocationRun.findMany({
      where: { examId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getMyAllocation(userId: string) {
    return this.db.seatAllocation.findMany({
      where: { userId },
      include: { centre: true, shift: true },
    });
  }
}

function buildSeatEventPayload(params: {
  examId: string;
  saved: {
    applicationId: string;
    userId: string;
    seatNumber: number;
    isGroundFloor: boolean;
    hasScribe: boolean;
    allocationVersion: number;
  };
  cand: { fullName: string; photoKey: string };
  centre: { id: string; name: string; district: string };
  shift: { id: string; label: string };
}) {
  return {
    examId: params.examId,
    applicationId: params.saved.applicationId,
    userId: params.saved.userId,
    fullName: params.cand.fullName,
    photoKey: params.cand.photoKey,
    centreId: params.centre.id,
    centreName: params.centre.name,
    district: params.centre.district,
    shiftId: params.shift.id,
    shiftLabel: params.shift.label,
    seatNumber: params.saved.seatNumber,
    isGroundFloor: params.saved.isGroundFloor,
    hasScribe: params.saved.hasScribe,
    allocationVersion: params.saved.allocationVersion,
  };
}
