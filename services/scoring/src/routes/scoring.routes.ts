import { Router } from 'express';
import { requireAuth } from '@parikshahub/shared';
import {
  syncCandidateController,
  ingestBatchController,
  recordAttendanceController,
  listSheetsController,
  listRosterController,
  listReviewQueueController,
  resolveReviewSheetController,
  listAlertsController,
  publishKeyController,
  listKeysController,
  runScoringController,
  fileObjectionController,
  listMyObjectionsController,
  listObjectionsController,
  resolveObjectionController,
  publishResultController,
  correctResultController,
  getMyResultsController,
  getExamRevisionsController,
} from '../controllers/scoring.controller';

export function createScoringRouter(): Router {
  const router = Router();

  router.post('/candidates/sync', requireAuth('ADMIN'), syncCandidateController);
  router.post('/batches/ingest', requireAuth('ADMIN', 'HUB'), ingestBatchController);
  router.post('/attendance', requireAuth('ADMIN', 'HUB'), recordAttendanceController);
  router.get('/sheets', requireAuth('ADMIN', 'HUB'), listSheetsController);
  router.get('/roster', requireAuth('ADMIN', 'HUB'), listRosterController);
  router.get('/reviews', requireAuth('ADMIN', 'REVIEWER'), listReviewQueueController);
  router.post('/reviews/:sheetId', requireAuth('ADMIN', 'REVIEWER'), resolveReviewSheetController);
  router.get('/alerts', requireAuth('ADMIN', 'HUB'), listAlertsController);

  router.post('/keys', requireAuth('ADMIN', 'SUBJECT_EXPERT'), publishKeyController);
  router.get('/keys', requireAuth(), listKeysController);
  router.post('/run', requireAuth('ADMIN'), runScoringController);

  router.post('/objections', requireAuth('CANDIDATE', 'ADMIN'), fileObjectionController);
  router.get('/objections/mine', requireAuth(), listMyObjectionsController);
  router.get('/objections', requireAuth('ADMIN', 'SUBJECT_EXPERT'), listObjectionsController);
  router.post(
    '/objections/:objectionId/resolve',
    requireAuth('ADMIN', 'SUBJECT_EXPERT'),
    resolveObjectionController
  );

  router.post('/results/publish', requireAuth('ADMIN'), publishResultController);
  router.post('/results/correct', requireAuth('ADMIN'), correctResultController);
  router.get('/results/mine', requireAuth(), getMyResultsController);
  router.get('/results/revisions/:examId', requireAuth('ADMIN', 'DEPARTMENT'), getExamRevisionsController);

  return router;
}
