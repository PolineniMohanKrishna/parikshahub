import { Request, Response, NextFunction } from 'express';
import { getClockState, setFrozenClock, advanceClock, resetClock } from '@parikshahub/shared';
import { SetClockDtoSchema, AdvanceClockDtoSchema } from '../dto/clock.dto';
import { checkUpstreamHealth } from '../services/proxy.service';

export async function healthController(_req: Request, res: Response) {
  const upstream = await checkUpstreamHealth();
  res.json({ status: 'ok', service: 'api-gateway', upstream });
}

export async function getClockController(_req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await getClockState());
  } catch (err) {
    next(err);
  }
}

export async function setClockController(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = SetClockDtoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten(), traceId: req.traceId });
      return;
    }
    res.json(await setFrozenClock(parsed.data.isoTime));
  } catch (err) {
    next(err);
  }
}

export async function advanceClockController(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = AdvanceClockDtoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten(), traceId: req.traceId });
      return;
    }
    res.json(await advanceClock(parsed.data.ms));
  } catch (err) {
    next(err);
  }
}

export async function resetClockController(_req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await resetClock());
  } catch (err) {
    next(err);
  }
}
