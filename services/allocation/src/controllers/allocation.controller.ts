import { Request, Response, NextFunction } from 'express';
import {
  CreateCentreDtoSchema,
  CreateShiftDtoSchema,
  IngestCandidateDtoSchema,
  RunAllocationDtoSchema,
} from '../dto/allocation.dto';
import { AllocationService } from '../services/allocation.service';

const allocationService = new AllocationService();

export async function createCentreController(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = CreateCentreDtoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten(), traceId: req.traceId });
      return;
    }
    const centre = await allocationService.createCentre(parsed.data);
    res.status(201).json({ centre, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function listCentresController(req: Request, res: Response, next: NextFunction) {
  try {
    const centres = await allocationService.listCentres();
    res.json({ centres, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function createShiftController(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = CreateShiftDtoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten(), traceId: req.traceId });
      return;
    }
    const shift = await allocationService.createShift(parsed.data);
    res.status(201).json({ shift, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function listShiftsController(req: Request, res: Response, next: NextFunction) {
  try {
    const examId = typeof req.query.examId === 'string' ? req.query.examId : undefined;
    const shifts = await allocationService.listShifts(examId);
    res.json({ shifts, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function ingestCandidateController(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = IngestCandidateDtoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten(), traceId: req.traceId });
      return;
    }
    const candidate = await allocationService.ingestCandidate(parsed.data);
    res.status(201).json({ candidate, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function runAllocationController(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = RunAllocationDtoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten(), traceId: req.traceId });
      return;
    }
    const sync = req.query.sync === 'true';
    if (sync) {
      const result = await allocationService.executeAllocationRun(
        parsed.data.examId,
        parsed.data.resetExisting,
        req.traceId
      );
      res.json({ ...result, status: 'COMPLETED', traceId: req.traceId });
      return;
    }
    const run = await allocationService.enqueueAllocationRun(parsed.data, req.traceId);
    res.status(202).json({ run, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function cancelCentreController(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await allocationService.cancelCentreAndReallocate(
      String(req.params.centreId),
      req.traceId
    );
    res.json({ ...result, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function listExamAllocationsController(req: Request, res: Response, next: NextFunction) {
  try {
    const examId = String(req.params.examId);
    const [allocations, runs] = await Promise.all([
      allocationService.getExamAllocations(examId),
      allocationService.getRuns(examId),
    ]);
    res.json({ allocations, runs, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function myAllocationsController(req: Request, res: Response, next: NextFunction) {
  try {
    const allocations = await allocationService.getMyAllocation(req.user!.sub);
    res.json({ allocations, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}
