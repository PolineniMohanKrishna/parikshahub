import { Router } from 'express';
import { requireAuth } from '@parikshahub/shared';
import {
  createExamController,
  listExamsController,
  listDistrictsController,
} from '../controllers/exam.controller';

export function createExamRouter(): Router {
  const router = Router();
  router.get('/', listExamsController);
  router.get('/districts', listDistrictsController);
  router.post('/', requireAuth('ADMIN'), createExamController);
  return router;
}
