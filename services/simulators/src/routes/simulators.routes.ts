import { Router } from 'express';
import {
  getFaultsController,
  updateFaultsController,
  resetFaultsController,
  createOrderController,
  getOrderStatusController,
  payOrderController,
  hubUploadBatchController,
  sendSmsController,
  getSmsReceiptController,
  listSmsController,
  sendWhatsAppController,
  listWhatsAppController,
  receiveDeptWebhookController,
  listDeptDeliveriesController,
} from '../controllers/simulators.controller';

export function createSimulatorsRouter(): Router {
  const router = Router();
  router.get('/faults', getFaultsController);
  router.post('/faults', updateFaultsController);
  router.post('/faults/reset', resetFaultsController);

  router.post('/payment-gateway/orders', createOrderController);
  router.get('/payment-gateway/orders/:orderId/status', getOrderStatusController);
  router.post('/payment-gateway/orders/:orderId/pay', payOrderController);
  router.post('/scanning-hub/upload-batch', hubUploadBatchController);

  router.post('/sms/send', sendSmsController);
  router.get('/sms/receipts/:messageId', getSmsReceiptController);
  router.get('/sms/sent', listSmsController);
  router.post('/whatsapp/send', sendWhatsAppController);
  router.get('/whatsapp/sent', listWhatsAppController);
  router.post('/departments/:deptId/webhook', receiveDeptWebhookController);
  router.get('/departments/:deptId/deliveries', listDeptDeliveriesController);
  return router;
}
