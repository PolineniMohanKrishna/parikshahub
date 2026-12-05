import { Router } from 'express';
import { requireAuth } from '@parikshahub/shared';
import {
  myNotificationsController,
  deptDeliveriesController,
  registerDepartmentController,
  whatsappReceiptController,
} from '../controllers/notifications.controller';

export function createNotificationsRouter(): Router {
  const router = Router();
  router.get('/mine', requireAuth(), myNotificationsController);
  router.get('/departments/:deptId/deliveries', requireAuth('ADMIN', 'DEPARTMENT'), deptDeliveriesController);
  router.post('/departments', requireAuth('ADMIN'), registerDepartmentController);
  router.post('/whatsapp/receipt', whatsappReceiptController);
  return router;
}
