import { Request, Response, NextFunction } from 'express';
import {
  IngestBatchDtoSchema,
  RecordAttendanceDtoSchema,
  ReviewSheetDtoSchema,
  PublishAnswerKeyDtoSchema,
  ScoreExamDtoSchema,
  PublishResultDtoSchema,
  CorrectResultDtoSchema,
  FileObjectionDtoSchema,
  ResolveObjectionDtoSchema,
  SyncExamMetaSchema,
} from '../dto/scoring.dto';
import { IngestionService } from '../services/ingestion.service';
import { KeyScoringService } from '../services/key-scoring.service';
import { ObjectionResultService } from '../services/objection-result.service';
import { ScoringHttpError } from '../services/errors';

const ingestion = new IngestionService();
const keyScoring = new KeyScoringService();
const objResults = new ObjectionResultService();

function validateOrThrow<T>(schema: { safeParse: (d: unknown) => any }, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ScoringHttpError(400, JSON.stringify(parsed.error.flatten()));
  }
  return parsed.data as T;
}

export async function syncCandidateController(req: Request, res: Response, next: NextFunction) {
  try {
    const dto = validateOrThrow<any>(SyncExamMetaSchema, req.body);
    const candidate = await ingestion.syncCandidateMeta(dto);
    res.json({ candidate, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function ingestBatchController(req: Request, res: Response, next: NextFunction) {
  try {
    const dto = validateOrThrow<any>(IngestBatchDtoSchema, req.body);
    const result = await ingestion.ingestBatch(dto, req.traceId);
    res.status(202).json({ ...result, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function recordAttendanceController(req: Request, res: Response, next: NextFunction) {
  try {
    const dto = validateOrThrow<any>(RecordAttendanceDtoSchema, req.body);
    const result = await ingestion.recordAttendance(dto, req.traceId);
    res.json({ ...result, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function listSheetsController(req: Request, res: Response, next: NextFunction) {
  try {
    const examId = String(req.query.examId || '');
    if (!examId) throw new ScoringHttpError(400, 'examId query parameter is required');
    const sheets = await ingestion.listSheets(examId);
    res.json({ sheets, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function listRosterController(req: Request, res: Response, next: NextFunction) {
  try {
    const examId = String(req.query.examId || '');
    if (!examId) throw new ScoringHttpError(400, 'examId query parameter is required');
    const data = await ingestion.listNonPiiRoster(examId);
    res.json({ ...data, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function listReviewQueueController(req: Request, res: Response, next: NextFunction) {
  try {
    const examId = req.query.examId ? String(req.query.examId) : undefined;
    const sheets = await ingestion.listReviewQueue(examId);
    res.json({ sheets, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function resolveReviewSheetController(req: Request, res: Response, next: NextFunction) {
  try {
    const dto = validateOrThrow<any>(ReviewSheetDtoSchema, req.body);
    const sheet = await ingestion.resolveReviewSheet(
      String(req.params.sheetId),
      req.user!.sub,
      dto.responses,
      req.traceId
    );
    res.json({ sheet, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function listAlertsController(req: Request, res: Response, next: NextFunction) {
  try {
    const examId = req.query.examId ? String(req.query.examId) : undefined;
    const alerts = await ingestion.listAlerts(examId);
    res.json({ alerts, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function publishKeyController(req: Request, res: Response, next: NextFunction) {
  try {
    const dto = validateOrThrow<any>(PublishAnswerKeyDtoSchema, req.body);
    const result = await keyScoring.publishAnswerKey(dto, req.user!.sub, req.traceId);
    res.status(201).json({ ...result, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function listKeysController(req: Request, res: Response, next: NextFunction) {
  try {
    const examId = String(req.query.examId || '');
    if (!examId) throw new ScoringHttpError(400, 'examId query parameter is required');
    const keys = await keyScoring.listKeys(examId);
    res.json({ keys, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function runScoringController(req: Request, res: Response, next: NextFunction) {
  try {
    const dto = validateOrThrow<any>(ScoreExamDtoSchema, req.body);
    const result = await keyScoring.scoreAndNormaliseExam(dto, req.traceId);
    res.json({ ...result, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function fileObjectionController(req: Request, res: Response, next: NextFunction) {
  try {
    const dto = validateOrThrow<any>(FileObjectionDtoSchema, req.body);
    const objection = await objResults.fileObjection(req.user!.sub, dto, req.traceId);
    res.status(201).json({ objection, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function listMyObjectionsController(req: Request, res: Response, next: NextFunction) {
  try {
    const objections = await objResults.listMyObjections(req.user!.sub);
    res.json({ objections, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function listObjectionsController(req: Request, res: Response, next: NextFunction) {
  try {
    const examId = req.query.examId ? String(req.query.examId) : undefined;
    const status = req.query.status ? String(req.query.status) : undefined;
    const objections = await objResults.listObjections(examId, status);
    res.json({ objections, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function resolveObjectionController(req: Request, res: Response, next: NextFunction) {
  try {
    const dto = validateOrThrow<any>(ResolveObjectionDtoSchema, req.body);
    const objection = await objResults.resolveObjection(
      String(req.params.objectionId),
      req.user!.sub,
      dto,
      req.traceId
    );
    res.json({ objection, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function publishResultController(req: Request, res: Response, next: NextFunction) {
  try {
    const dto = validateOrThrow<any>(PublishResultDtoSchema, req.body);
    const result = await objResults.publishResult(dto, req.traceId);
    res.status(201).json({ ...result, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function correctResultController(req: Request, res: Response, next: NextFunction) {
  try {
    const dto = validateOrThrow<any>(CorrectResultDtoSchema, req.body);
    const result = await objResults.correctResult(dto, req.traceId);
    res.status(201).json({ ...result, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function getMyResultsController(req: Request, res: Response, next: NextFunction) {
  try {
    const examId = req.query.examId ? String(req.query.examId) : undefined;
    const results = await objResults.getMyResults(req.user!.sub, req.traceId, examId);
    res.json({ results, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function getExamRevisionsController(req: Request, res: Response, next: NextFunction) {
  try {
    const examId = String(req.params.examId);
    const revisions = await objResults.getExamRevisions(examId, req.user!.role, req.traceId);
    res.json({ revisions, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}
