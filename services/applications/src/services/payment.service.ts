import {
  buildDomainEvent,
  EventTypes,
  now as clockNow,
  logInfo,
  getConfig,
} from '@parikshahub/shared';
import { getApplicationsDb } from '../db';
import { InitiatePaymentDto, PaymentCallbackDto } from '../dto/payment.dto';
import { HttpError } from './auth.service';

const SERVICE_NAME = 'applications-service';

export class PaymentService {
  private readonly db = getApplicationsDb();

  async initiate(userId: string, role: string, dto: InitiatePaymentDto, traceId: string) {
    const idempotencyKey = `${dto.purpose}:${dto.referenceId}`;
    let amount = dto.amount ?? 100;
    let resolvedAppId = dto.applicationId ?? null;

    if (dto.purpose === 'EXAM_FEE') {
      const appRow = await this.db.application.findUnique({
        where: { id: dto.referenceId },
        include: { exam: true },
      });
      if (!appRow) {
        throw new HttpError(404, 'Application not found');
      }
      if (role !== 'ADMIN' && appRow.userId !== userId) {
        throw new HttpError(403, 'Forbidden');
      }
      if (appRow.feeWaiver) {
        throw new HttpError(400, 'Application has a full fee waiver');
      }
      resolvedAppId = appRow.id;
      amount = appRow.exam.feeAmount;
    }

    const existing = await this.db.payment.findUnique({ where: { idempotencyKey } });
    if (existing) {
      if (existing.status === 'PAID' || existing.status === 'REFUNDED' || existing.status === 'REFUND_PENDING') {
        return { alreadyPaid: true, payment: existing, created: false };
      }
      if (existing.gatewayOrderId) {
        // Check authoritative gateway status before allowing a second pay attempt
        const check = await this.reconcile(existing.id, userId, role, traceId).catch(() => null);
        if (check?.payment?.status === 'PAID') {
          return { alreadyPaid: true, payment: check.payment, created: false };
        }
        return { alreadyPaid: false, payment: existing, created: false };
      }
    }

    const cfg = getConfig();
    const orderResp = await fetch(`${cfg.urls.simulators}/sim/payment-gateway/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-trace-id': traceId },
      body: JSON.stringify({
        idempotencyKey,
        amount,
        purpose: dto.purpose,
        referenceId: dto.referenceId,
        callbackUrl: `${cfg.urls.applications}/payments/callback`,
      }),
    });
    if (!orderResp.ok) {
      const detail = await orderResp.text();
      throw new HttpError(502, `Payment gateway unavailable: ${detail}`);
    }

    const orderData = (await orderResp.json()) as { orderId: string };
    const payment = await this.db.payment.upsert({
      where: { idempotencyKey },
      create: {
        applicationId: resolvedAppId,
        userId,
        purpose: dto.purpose,
        referenceId: dto.referenceId,
        amount,
        status: 'PENDING',
        gatewayOrderId: orderData.orderId,
        idempotencyKey,
      },
      update: {
        gatewayOrderId: orderData.orderId,
      },
    });

    return { alreadyPaid: false, payment, created: true };
  }

  async handleCallback(dto: PaymentCallbackDto, traceId: string) {
    const result = await this.finalizePaymentConfirmation(
      dto.gatewayOrderId,
      dto.gatewayPaymentId,
      dto.status,
      traceId,
      'CALLBACK'
    );
    if ('notFound' in result) {
      throw new HttpError(404, 'Order not found');
    }
    logInfo(SERVICE_NAME, traceId, 'Processed payment callback', {
      orderId: dto.gatewayOrderId,
      idempotent: result.idempotent,
      status: result.payment.status,
    });
    return result;
  }

  async reconcile(paymentId: string, requesterId: string, requesterRole: string, traceId: string) {
    const payment = await this.db.payment.findUnique({ where: { id: paymentId } });
    if (!payment) {
      throw new HttpError(404, 'Payment not found');
    }
    if (requesterRole !== 'ADMIN' && payment.userId !== requesterId) {
      throw new HttpError(403, 'Forbidden');
    }
    if (payment.status === 'PAID' || payment.status === 'REFUNDED' || payment.status === 'REFUND_PENDING') {
      return { reconciled: false, payment };
    }
    if (!payment.gatewayOrderId) {
      throw new HttpError(400, 'No gateway order associated');
    }

    const cfg = getConfig();
    const statusResp = await fetch(
      `${cfg.urls.simulators}/sim/payment-gateway/orders/${payment.gatewayOrderId}/status`,
      { headers: { 'x-trace-id': traceId } }
    );
    if (!statusResp.ok) {
      throw new HttpError(502, 'Gateway status query failed');
    }
    const gw = (await statusResp.json()) as {
      orderId: string;
      status: 'PENDING' | 'PAID' | 'FAILED';
      gatewayPaymentId?: string;
    };

    if (gw.status === 'PAID' && gw.gatewayPaymentId) {
      const result = await this.finalizePaymentConfirmation(
        gw.orderId,
        gw.gatewayPaymentId,
        'PAID',
        traceId,
        'RECONCILE'
      );
      if ('payment' in result) {
        return { reconciled: true, payment: result.payment };
      }
    }

    return { reconciled: false, gatewayStatus: gw.status, payment };
  }

  async getById(paymentId: string, requesterId: string, requesterRole: string) {
    const payment = await this.db.payment.findUnique({ where: { id: paymentId } });
    if (!payment) {
      throw new HttpError(404, 'Payment not found');
    }
    if (requesterRole !== 'ADMIN' && payment.userId !== requesterId) {
      throw new HttpError(403, 'Forbidden');
    }
    return payment;
  }

  async processIdempotentRefund(paymentOrRefId: string, traceId: string) {
    const result = await this.db.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM applications."Payment"
        WHERE id = ${paymentOrRefId} OR "referenceId" = ${paymentOrRefId}
        FOR UPDATE
      `;
      if (locked.length === 0) {
        return { notFound: true as const };
      }

      const payment = await tx.payment.findUniqueOrThrow({ where: { id: locked[0].id } });
      if (payment.status === 'REFUNDED') {
        return { idempotent: true as const, refunded: false as const, payment };
      }
      if (payment.status !== 'PAID' && payment.status !== 'REFUND_PENDING') {
        return { idempotent: false as const, refunded: false as const, payment };
      }

      const refundKey = payment.refundIdempotencyKey || `refund:${payment.purpose}:${payment.referenceId}`;
      const updated = await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: 'REFUNDED',
          refundIdempotencyKey: refundKey,
        },
      });
      logInfo(SERVICE_NAME, traceId, 'Processed idempotent refund', { paymentId: updated.id, refundKey });
      return { idempotent: false as const, refunded: true as const, payment: updated };
    });

    if ('notFound' in result) {
      throw new HttpError(404, 'Payment not found');
    }
    return result;
  }

  private async finalizePaymentConfirmation(
    gatewayOrderId: string,
    gatewayPaymentId: string,
    status: 'PAID' | 'FAILED',
    traceId: string,
    source: 'CALLBACK' | 'RECONCILE'
  ) {
    const effectiveNow = await clockNow();
    return this.db.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM applications."Payment"
        WHERE "gatewayOrderId" = ${gatewayOrderId}
        FOR UPDATE
      `;
      if (locked.length === 0) {
        return { notFound: true as const };
      }

      const payment = await tx.payment.findUniqueOrThrow({ where: { id: locked[0].id } });

      // Invariant 1: once paid or refunded, duplicate/late callbacks or failures are ignored
      if (payment.status === 'PAID' || payment.status === 'REFUND_PENDING' || payment.status === 'REFUNDED') {
        return { idempotent: true as const, payment };
      }

      if (status === 'FAILED') {
        const updated = await tx.payment.update({
          where: { id: payment.id },
          data: { status: 'FAILED', gatewayPaymentId },
        });
        return { idempotent: false as const, payment: updated };
      }

      const updated = await tx.payment.update({
        where: { id: payment.id },
        data: { status: 'PAID', gatewayPaymentId },
      });

      if (payment.purpose === 'EXAM_FEE' && payment.applicationId) {
        const appRow = await tx.application.update({
          where: { id: payment.applicationId },
          data: { status: 'SUBMITTED', appliedAt: effectiveNow },
          include: { user: true },
        });

        const subEvt = buildDomainEvent(
          {
            eventType: EventTypes.APPLICATION_SUBMITTED,
            traceId,
            producer: SERVICE_NAME,
            aggregateId: appRow.id,
            payload: {
              applicationId: appRow.id,
              userId: appRow.userId,
              examId: appRow.examId,
              fullName: appRow.user.fullName,
              email: appRow.user.email,
              phone: appRow.user.phone,
              dob: appRow.user.dob,
              districtPref1: appRow.districtPref1,
              districtPref2: appRow.districtPref2,
              districtPref3: appRow.districtPref3,
              needsGroundFloor: appRow.needsGroundFloor,
              needsScribe: appRow.needsScribe,
              photoKey: appRow.photoKey,
              appliedAt: effectiveNow.toISOString(),
            },
          },
          effectiveNow
        );
        await tx.outboxEvent.create({
          data: {
            id: subEvt.eventId,
            eventType: subEvt.eventType,
            version: subEvt.version,
            traceId: subEvt.traceId,
            producer: subEvt.producer,
            aggregateId: subEvt.aggregateId,
            payload: subEvt.payload as any,
            occurredAt: effectiveNow,
          },
        });
      }

      const payEvt = buildDomainEvent(
        {
          eventType: EventTypes.PAYMENT_CONFIRMED,
          traceId,
          producer: SERVICE_NAME,
          aggregateId: updated.id,
          payload: {
            paymentId: updated.id,
            purpose: updated.purpose,
            referenceId: updated.referenceId,
            applicationId: updated.applicationId,
            userId: updated.userId,
            amount: updated.amount,
            gatewayOrderId,
            gatewayPaymentId,
            source,
          },
        },
        effectiveNow
      );
      await tx.outboxEvent.create({
        data: {
          id: payEvt.eventId,
          eventType: payEvt.eventType,
          version: payEvt.version,
          traceId: payEvt.traceId,
          producer: payEvt.producer,
          aggregateId: payEvt.aggregateId,
          payload: payEvt.payload as any,
          occurredAt: effectiveNow,
        },
      });

      return { idempotent: false as const, payment: updated };
    });
  }
}
