import { Request, Response, NextFunction } from 'express';
import { SAPTAGIRI_DISTRICTS } from '@parikshahub/shared';
import { CreateExamDtoSchema } from '../dto/exam.dto';
import { ExamService } from '../services/exam.service';

const examService = new ExamService();

export async function createExamController(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = CreateExamDtoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten(), traceId: req.traceId });
      return;
    }
    const exam = await examService.create(parsed.data);
    res.status(201).json({ exam, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function listExamsController(req: Request, res: Response, next: NextFunction) {
  try {
    const exams = await examService.list();
    res.json({ exams, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export function listDistrictsController(req: Request, res: Response) {
  res.json({ districts: SAPTAGIRI_DISTRICTS, traceId: req.traceId });
}
