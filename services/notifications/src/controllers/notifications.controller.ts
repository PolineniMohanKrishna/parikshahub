import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { NotificationsService, NotificationHttpError } from '../services/notifications.service';

const notifService = new NotificationsService();

const RegisterDeptSchema = z.object({
  deptId: z.string().min(1),
  name: z.string().min(1),
  webhookUrl: z.string().url(),
  hmacSecret: z.string().min(4),
  active: z.boolean().optional(),
});

export async function myNotificationsController(req: Request, res: Response, next: NextFunction) {
  try {
    const items = await notifService.listMyNotifications(req.user!.sub);
    res.json({ notifications: items, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function deptDeliveriesController(req: Request, res: Response, next: NextFunction) {
  try {
    const deptId = req.user!.role === 'ADMIN'
      ? String(req.params.deptId || 'DEPT-PWD')
      : req.user!.departmentId || String(req.params.deptId);
    if (!deptId) {
      throw new NotificationHttpError(400, 'deptId is required');
    }
    const deliveries = await notifService.listDepartmentDeliveries(deptId);
    res.json({ deliveries, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function registerDepartmentController(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = RegisterDeptSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten(), traceId: req.traceId });
      return;
    }
    const subscription = await notifService.ensureDepartmentSubscription(parsed.data);
    res.status(201).json({ subscription, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}

export async function whatsappReceiptController(req: Request, res: Response, next: NextFunction) {
  try {
    const messageId = String(req.body?.messageId || '');
    if (messageId) {
      await notifService.handleWhatsAppReceipt(messageId);
    }
    res.json({ ok: true, traceId: req.traceId });
  } catch (err) {
    next(err);
  }
}
