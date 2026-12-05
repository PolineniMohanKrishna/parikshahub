import { Router } from 'express';
import { requireAuth } from '@parikshahub/shared';
import {
  createCentreController,
  listCentresController,
  createShiftController,
  listShiftsController,
  ingestCandidateController,
  runAllocationController,
  cancelCentreController,
  listExamAllocationsController,
  myAllocationsController,
} from '../controllers/allocation.controller';

export function createAllocationRouter(): Router {
  const router = Router();
  router.get('/centres', requireAuth('ADMIN'), listCentresController);
  router.post('/centres', requireAuth('ADMIN'), createCentreController);
  router.post('/centres/:centreId/cancel', requireAuth('ADMIN'), cancelCentreController);

  router.get('/shifts', listShiftsController);
  router.post('/shifts', requireAuth('ADMIN'), createShiftController);

  router.post('/candidates', requireAuth('ADMIN'), ingestCandidateController);
  router.post('/run', requireAuth('ADMIN'), runAllocationController);
  router.get('/exams/:examId', requireAuth('ADMIN'), listExamAllocationsController);
  router.get('/mine', requireAuth('CANDIDATE'), myAllocationsController);

  return router;
}
