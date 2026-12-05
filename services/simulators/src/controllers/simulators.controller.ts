import { Request, Response, NextFunction } from 'express';
import {
  CreateOrderDtoSchema,
  PayOrderDtoSchema,
  UpdateFaultsDtoSchema,
  HubUploadDtoSchema,
  SendSmsDtoSchema,
  SendWhatsAppDtoSchema,
} from '../dto/simulators.dto';
import { PaymentGatewaySimService } from '../services/payment-gateway.service';
import { ScanningHubSimService } from '../services/scanning-hub.service';
import { MessagingSimService } from '../services/messaging-sim.service';

const simService = new PaymentGatewaySimService();
const hubSimService = new ScanningHubSimService();
const msgSimService = new MessagingSimService();

export function getFaultsController(_req: Request, res: Response) {
  res.json({ faults: { ...simService.getFaults(), ...msgSimService.getFaults() } });
}

export function updateFaultsController(req: Request, res: Response) {
  const parsed = UpdateFaultsDtoSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.flatten(), traceId: req.traceId });
    return;
  }
  const pay = simService.updateFaults(parsed.data);
  const msg = msgSimService.updateFaults(parsed.data);
  res.json({ faults: { ...pay, ...msg }, traceId: req.traceId });
}

export function resetFaultsController(_req: Request, res: Response) {
  const pay = simService.resetFaults();
  msgSimService.reset();
  res.json({ faults: { ...pay, ...msgSimService.getFaults() } });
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

export function sendSmsController(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = SendSmsDtoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten(), traceId: req.traceId });
      return;
    }
    res.status(202).json(msgSimService.sendSms(parsed.data, req.traceId));
  } catch (err) {
    next(err);
  }
}

export function getSmsReceiptController(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(msgSimService.getSmsReceipt(String(req.params.messageId)));
  } catch (err) {
    next(err);
  }
}

export function listSmsController(_req: Request, res: Response) {
  res.json({ messages: msgSimService.listSms() });
}

export function sendWhatsAppController(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = SendWhatsAppDtoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten(), traceId: req.traceId });
      return;
    }
    res.status(202).json(msgSimService.sendWhatsApp(parsed.data, req.traceId));
  } catch (err) {
    next(err);
  }
}

export function listWhatsAppController(_req: Request, res: Response) {
  res.json({ messages: msgSimService.listWhatsApp() });
}

export function receiveDeptWebhookController(req: Request, res: Response, next: NextFunction) {
  try {
    const rawBody = JSON.stringify(req.body || {});
    const result = msgSimService.receiveDepartmentWebhook(
      String(req.params.deptId),
      {
        signature: req.header('x-parikshahub-signature'),
        timestamp: req.header('x-parikshahub-timestamp'),
      },
      rawBody,
      req.body,
      req.traceId
    );
    res.json(result);
  } catch (err) {
    next(err);
  }
}

export function listDeptDeliveriesController(req: Request, res: Response) {
  res.json({ deliveries: msgSimService.listDepartmentDeliveries(String(req.params.deptId)) });
}
