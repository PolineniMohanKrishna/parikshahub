import { Router } from 'express';
import { requireAuth } from '@parikshahub/shared';
import {
  initiatePaymentController,
  paymentCallbackController,
  reconcilePaymentController,
  getPaymentController,
  refundPaymentController,
} from '../controllers/payment.controller';

export function createPaymentRouter(): Router {
  const router = Router();
  router.post('/initiate', requireAuth('CANDIDATE', 'ADMIN'), initiatePaymentController);
  router.post('/callback', paymentCallbackController);
  router.post('/:id/reconcile', requireAuth('CANDIDATE', 'ADMIN'), reconcilePaymentController);
  router.get('/:id', requireAuth('CANDIDATE', 'ADMIN'), getPaymentController);
  router.post('/:id/refund', requireAuth('ADMIN'), refundPaymentController);
  return router;
}
