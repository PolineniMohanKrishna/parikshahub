import { Request, Response, NextFunction } from 'express';
import { InitiatePaymentDtoSchema, PaymentCallbackDtoSchema } from '../dto/payment.dto';
import { PaymentService } from '../services/payment.service';

const paymentService = new PaymentService();

export async function initiatePaymentController(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = InitiatePaymentDtoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten(), traceId: req.traceId });
      return;
    }
    const result = await paymentService.initiate(
      req.user!.sub,
      req.user!.role,
      parsed.data,
      req.traceId
    );
    res.status(result.created ? 201 : 200).json({ ...result, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function paymentCallbackController(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = PaymentCallbackDtoSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten(), traceId: req.traceId });
      return;
    }
    const result = await paymentService.handleCallback(parsed.data, req.traceId);
    res.json({ idempotent: result.idempotent, payment: result.payment, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function reconcilePaymentController(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await paymentService.reconcile(
      String(req.params.id),
      req.user!.sub,
      req.user!.role,
      req.traceId
    );
    res.json({ ...result, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function getPaymentController(req: Request, res: Response, next: NextFunction) {
  try {
    const payment = await paymentService.getById(
      String(req.params.id),
      req.user!.sub,
      req.user!.role
    );
    res.json({ payment, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function refundPaymentController(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await paymentService.processIdempotentRefund(String(req.params.id), req.traceId);
    res.json({ ...result, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}
