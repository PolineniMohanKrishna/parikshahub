import { Request, Response, NextFunction } from 'express';
import {
  CreateOrderDtoSchema,
  PayOrderDtoSchema,
  UpdateFaultsDtoSchema,
  HubUploadDtoSchema,
} from '../dto/simulators.dto';
import { PaymentGatewaySimService } from '../services/payment-gateway.service';
import { ScanningHubSimService } from '../services/scanning-hub.service';

const simService = new PaymentGatewaySimService();
const hubSimService = new ScanningHubSimService();

export function getFaultsController(_req: Request, res: Response) {
  res.json({ faults: simService.getFaults() });
}

export function updateFaultsController(req: Request, res: Response) {
  const parsed = UpdateFaultsDtoSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten(), traceId: req.traceId });
    return;
  }
  res.json({ faults: simService.updateFaults(parsed.data), traceId: req.traceId });
}

export function resetFaultsController(_req: Request, res: Response) {
  res.json({ faults: simService.resetFaults() });
}

export function createOrderController(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = CreateOrderDtoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten(), traceId: req.traceId });
      return;
    }
    const result = simService.createOrder(parsed.data);
    res.status(result.existing ? 200 : 201).json(result);
  } catch (err) {
    next(err);
  }
}

export function getOrderStatusController(req: Request, res: Response, next: NextFunction) {
  try {
    const result = simService.getOrderStatus(String(req.params.orderId));
    res.json(result);
  } catch (err) {
    next(err);
  }
}

export async function payOrderController(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = PayOrderDtoSchema.safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten(), traceId: req.traceId });
      return;
    }
    const result = await simService.payOrder(String(req.params.orderId), parsed.data, req.traceId);
    res.json({ ...result, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function hubUploadBatchController(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = HubUploadDtoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten(), traceId: req.traceId });
      return;
    }
    const result = await hubSimService.uploadBatch(
      parsed.data,
      req.header('authorization'),
      req.traceId
    );
    res.status(result.partialFailure ? 503 : 202).json({ ...result, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}
