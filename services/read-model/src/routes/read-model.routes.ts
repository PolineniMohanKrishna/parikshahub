import { Router } from 'express';
import { requireAuth } from '@parikshahub/shared';
import {
  myResultsReadController,
  meritReadController,
  qrReadController,
  rebuildMeritController,
  traceLookupController,
} from '../controllers/read-model.controller';

export function createReadModelRouter(): Router {
  const router = Router();
  router.get('/results/mine', requireAuth(), myResultsReadController);
  router.get('/merit/:examId', requireAuth(), meritReadController);
  router.get('/qr/:qrToken', qrReadController);
  router.post('/merit/:examId/rebuild', requireAuth('ADMIN'), rebuildMeritController);
  router.get('/trace/:traceId', requireAuth('ADMIN'), traceLookupController);
  return router;
}
