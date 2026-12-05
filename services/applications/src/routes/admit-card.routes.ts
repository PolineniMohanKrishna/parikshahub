import { Router } from 'express';
import { requireAuth } from '@parikshahub/shared';
import {
  myAdmitCardsController,
  downloadAdmitCardPdfController,
  verifyQrController,
} from '../controllers/admit-card.controller';

export function createAdmitCardRouter(): Router {
  const router = Router();
  router.get('/mine', requireAuth('CANDIDATE', 'ADMIN'), myAdmitCardsController);
  router.get('/:id/pdf', requireAuth('CANDIDATE', 'ADMIN'), downloadAdmitCardPdfController);
  router.get('/verify/:qrToken', verifyQrController);
  return router;
}
