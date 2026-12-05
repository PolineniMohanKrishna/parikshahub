import { Request, Response, NextFunction } from 'express';
import { ReadModelService } from '../services/read-model.service';

const readService = new ReadModelService();

export async function myResultsReadController(req: Request, res: Response, next: NextFunction) {
  try {
    const examId = req.query.examId ? String(req.query.examId) : undefined;
    const results = await readService.getMyResultsFromReadModel(req.user!.sub, examId);
    res.json({ results, source: 'read-model', traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function meritReadController(req: Request, res: Response, next: NextFunction) {
  try {
    const limit = req.query.limit ? Number(req.query.limit) : 100;
    const result = await readService.getMeritListFromReadModel(String(req.params.examId), limit);
    res.json({ ...result, source: 'read-model', traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function qrReadController(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await readService.verifyQrFromReadModel(String(req.params.qrToken));
    res.json({ ...result, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function rebuildMeritController(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await readService.rebuildMeritFromHistory(String(req.params.examId), req.traceId);
    res.json({ ...result, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function traceLookupController(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await readService.lookupTrace(String(req.params.traceId));
    res.json(result);
  } catch (err) {
    next(err);
  }
}
