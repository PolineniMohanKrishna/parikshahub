import { Router } from 'express';
import { requireAuth } from '@parikshahub/shared';
import {
  getClockController,
  setClockController,
  advanceClockController,
  resetClockController,
} from '../controllers/clock.controller';

export function createClockRouter(): Router {
  const router = Router();
  router.get('/', getClockController);
  router.post('/set', requireAuth('ADMIN'), setClockController);
  router.post('/advance', requireAuth('ADMIN'), advanceClockController);
  router.post('/reset', requireAuth('ADMIN'), resetClockController);
  return router;
}
