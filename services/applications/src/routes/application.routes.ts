import { Router } from 'express';
import { requireAuth } from '@parikshahub/shared';
import {
  createApplicationController,
  listMyApplicationsController,
  getApplicationController,
  getApplicationPhotoController,
  updateApplicationPhotoController,
} from '../controllers/application.controller';

export function createApplicationRouter(): Router {
  const router = Router();
  router.post('/', requireAuth('CANDIDATE'), createApplicationController);
  router.get('/mine', requireAuth('CANDIDATE'), listMyApplicationsController);
  router.get('/:id', requireAuth('CANDIDATE', 'ADMIN'), getApplicationController);
  router.get('/:id/photo', requireAuth('CANDIDATE', 'ADMIN'), getApplicationPhotoController);
  router.patch('/:id/photo', requireAuth('CANDIDATE'), updateApplicationPhotoController);
  return router;
}
