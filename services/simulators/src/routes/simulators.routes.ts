import { Router } from 'express';
import {
  getFaultsController,
  updateFaultsController,
  resetFaultsController,
  createOrderController,
  getOrderStatusController,
  payOrderController,
  hubUploadBatchController,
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
  return router;
}
