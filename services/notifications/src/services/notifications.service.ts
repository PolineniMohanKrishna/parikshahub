import crypto from 'crypto';
import {
  QueueNames,
  getBroker,
  getConfig,
  now as clockNow,
  logInfo,
  logError,
  NormalizedResultPayload,
} from '@parikshahub/shared';
import { getNotificationsDb } from '../db';

const SERVICE_NAME = 'notifications-service';

export class NotificationHttpError extends Error {
  constructor(public readonly statusCode: number, message: string) {
    super(message);
    this.name = 'NotificationHttpError';
  }
}

export class NotificationsService {
  private readonly db = getNotificationsDb();

  async syncContact(input: { userId: string; fullName: string; phone: string; email: string }) {
    return this.db.contactDirectory.upsert({
      where: { userId: input.userId },
      create: input,
      update: { fullName: input.fullName, phone: input.phone, email: input.email },
    });
  }

  async ensureDepartmentSubscription(dept: {
    deptId: string;
    name: string;
    webhookUrl: string;
    hmacSecret: string;
    active?: boolean;
  }) {
    return this.db.departmentSubscription.upsert({
      where: { deptId: dept.deptId },
      create: {
        deptId: dept.deptId,
        name: dept.name,
        webhookUrl: dept.webhookUrl,
        hmacSecret: dept.hmacSecret,
        active: dept.active ?? true,
      },
      update: {
        name: dept.name,
        webhookUrl: dept.webhookUrl,
        hmacSecret: dept.hmacSecret,
        ...(dept.active !== undefined ? { active: dept.active } : {}),
      },
    });
  }

  /**
   * Queues a primary SMS notification idempotently using unique(recipientId, eventType, referenceKey, channel)
   * so the same user never gets duplicated on the same channel (Invariant 9).
   */
  async enqueueCandidateNotification(params: {
    recipientId: string;
    eventType: string;
    referenceKey: string;
    body: string;
    traceId: string;
    verifyDelayMs?: number;
  }) {
    let createdRow: { id: string } | null = null;
    try {
      createdRow = await this.db.notificationDispatch.create({
        data: {
          recipientId: params.recipientId,
          eventType: params.eventType,
          referenceKey: params.referenceKey,
          channel: 'SMS',
          status: 'QUEUED',
          body: params.body,
        },
        select: { id: true },
      });
    } catch {
      // Unique constraint hit: already queued or delivered on SMS for this event+referenceKey
      return null;
    }

    await getBroker().enqueue(
      QueueNames.NOTIFY_SMS,
      {
        dispatchId: createdRow.id,
        recipientId: params.recipientId,
        referenceKey: params.referenceKey,
        verifyDelayMs: params.verifyDelayMs ?? 140,
      },
      { traceId: params.traceId, maxAttempts: 12 }
    );
    return createdRow.id;
  }

  /**
   * Handles published/corrected result events (both v1 and v2 shapes via NormalizedResultPayload):
   * - Enqueues primary SMS notification per candidate (Scenario 13).
   * - Enqueues signed HMAC webhooks to every active recruiting department (Scenario 14).
   */
  async handleResultNotificationEvent(
    eventId: string,
    eventType: string,
    normalized: NormalizedResultPayload,
    traceId: string
  ) {
    const refKey = `${normalized.examId}:rev${normalized.revision}`;
    for (const entry of normalized.entries) {
      const msg =
        eventType === 'result.corrected'
          ? `ParikshaHub Result Corrected (Rev ${normalized.revision}): Rank #${entry.rank}, Normalised ${entry.normalisedMarks}. Reason: ${normalized.reason}`
          : `ParikshaHub Result Published (Rev ${normalized.revision}): Rank #${entry.rank}, Normalised ${entry.normalisedMarks}.`;
      await this.enqueueCandidateNotification({
        recipientId: entry.userId,
        eventType,
        referenceKey: refKey,
        body: msg,
        traceId,
      });
    }

    const subs = await this.db.departmentSubscription.findMany({ where: { active: true } });
    for (const sub of subs) {
      let delivery: { id: string } | null = null;
      try {
        delivery = await this.db.departmentDelivery.create({
          data: {
            deptId: sub.deptId,
            eventId,
            eventType,
            examId: normalized.examId,
            revision: normalized.revision,
            status: 'QUEUED',
            payload: {
              eventId,
              eventType,
              examId: normalized.examId,
              revision: normalized.revision,
              normalisationVersion: normalized.normalisationVersion,
              reason: normalized.reason,
              publishedAt: normalized.publishedAt,
              entries: normalized.entries,
            } as any,
          },
          select: { id: true },
        });
      } catch {
        continue; // Already queued for this (deptId, eventId)
      }

      await getBroker().enqueue(
        QueueNames.NOTIFY_DEPT,
        { deliveryId: delivery.id },
        // High retry allowance so 24-hour simulated department outages recover smoothly once back online
        { traceId, maxAttempts: 25 }
      );
    }
  }

  /** Sends SMS to vendor; throws on HTTP 429 for backoff retry and schedules delayed receipt check. */
  async processSmsJob(
    job: { dispatchId: string; recipientId: string; referenceKey: string; verifyDelayMs?: number },
    traceId: string
  ) {
    const row = await this.db.notificationDispatch.findUnique({ where: { id: job.dispatchId } });
    if (!row || row.status === 'DELIVERED' || row.status === 'DROPPED_FALLBACK') return;

    const contact = await this.db.contactDirectory.findUnique({ where: { userId: row.recipientId } });
    const recipient = contact?.phone || row.recipientId;
    const cfg = getConfig();

    const resp = await fetch(`${cfg.urls.simulators}/sim/sms/send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-trace-id': traceId },
      body: JSON.stringify({
        recipient,
        body: row.body,
        referenceKey: `${row.eventType}:${row.referenceKey}`,
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      await this.db.notificationDispatch.update({
        where: { id: row.id },
        data: { attemptCount: { increment: 1 }, lastError: `HTTP ${resp.status}: ${errText}` },
      });
      throw new Error(`SMS vendor rejected (${resp.status}): ${errText}`);
    }

    const data = (await resp.json()) as { accepted: boolean; messageId: string };
    await this.db.notificationDispatch.update({
      where: { id: row.id },
      data: {
        status: 'ACCEPTED',
        vendorMessageId: data.messageId,
        attemptCount: { increment: 1 },
      },
    });

    await getBroker().enqueue(
      QueueNames.NOTIFY_VERIFY,
      { dispatchId: row.id, vendorMessageId: data.messageId },
      { traceId, delayMs: job.verifyDelayMs ?? 120 }
    );
  }

  /**
   * Scenario 13: Detects when the SMS vendor accepted a message but silently dropped it.
   * Falls back exactly once to WHATSAPP for dropped recipients while never duplicating SMS/WhatsApp.
   */
  async processSmsVerifyJob(job: { dispatchId: string; vendorMessageId: string }, traceId: string) {
    const row = await this.db.notificationDispatch.findUnique({ where: { id: job.dispatchId } });
    if (!row || row.status === 'DELIVERED' || row.status === 'DROPPED_FALLBACK') return;

    const cfg = getConfig();
    const resp = await fetch(`${cfg.urls.simulators}/sim/sms/receipts/${job.vendorMessageId}`, {
      headers: { 'x-trace-id': traceId },
    });
    if (!resp.ok) {
      throw new Error(`SMS receipt check failed (${resp.status})`);
    }
    const receipt = (await resp.json()) as { delivered: boolean };

    if (receipt.delivered) {
      await this.db.notificationDispatch.update({
        where: { id: row.id },
        data: { status: 'DELIVERED' },
      });
      return;
    }

    // Silent drop detected -> promote to WhatsApp fallback idempotently
    await this.db.notificationDispatch.update({
      where: { id: row.id },
      data: { status: 'DROPPED_FALLBACK' },
    });

    let waRow: { id: string } | null = null;
    try {
      waRow = await this.db.notificationDispatch.create({
        data: {
          recipientId: row.recipientId,
          eventType: row.eventType,
          referenceKey: row.referenceKey,
          channel: 'WHATSAPP',
          status: 'QUEUED',
          body: row.body,
        },
        select: { id: true },
      });
    } catch {
      return; // Fallback already queued/sent
    }

    await getBroker().enqueue(
      QueueNames.NOTIFY_WHATSAPP,
      { dispatchId: waRow.id },
      { traceId, priority: 'high' }
    );
    logInfo(SERVICE_NAME, traceId, 'Detected silent SMS drop; queued WhatsApp fallback', {
      recipientId: row.recipientId,
      referenceKey: row.referenceKey,
    });
  }

  /** Sends fallback WhatsApp message once after a silent SMS drop; delivery updates arrive async. */
  async processWhatsAppJob(job: { dispatchId: string }, traceId: string) {
    const row = await this.db.notificationDispatch.findUnique({ where: { id: job.dispatchId } });
    if (!row || row.status === 'DELIVERED' || row.status === 'ACCEPTED') return;

    const contact = await this.db.contactDirectory.findUnique({ where: { userId: row.recipientId } });
    const recipient = contact?.phone || row.recipientId;
    const cfg = getConfig();

    const resp = await fetch(`${cfg.urls.simulators}/sim/whatsapp/send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-trace-id': traceId },
      body: JSON.stringify({
        recipient,
        body: row.body,
        referenceKey: `${row.eventType}:${row.referenceKey}`,
        receiptCallbackUrl: `${cfg.urls.notifications}/notifications/whatsapp/receipt`,
      }),
    });
    if (!resp.ok) {
      throw new Error(`WhatsApp vendor failed (${resp.status})`);
    }
    const data = (await resp.json()) as { accepted: boolean; messageId: string };
    await this.db.notificationDispatch.update({
      where: { id: row.id },
      data: {
        status: 'ACCEPTED',
        vendorMessageId: data.messageId,
        attemptCount: { increment: 1 },
      },
    });
  }

  async handleWhatsAppReceipt(vendorMessageId: string) {
    await this.db.notificationDispatch.updateMany({
      where: { vendorMessageId, channel: 'WHATSAPP' },
      data: { status: 'DELIVERED' },
    });
  }

  /**
   * Delivers HMAC-SHA256 signed department selection payloads (`x-parikshahub-signature`).
   * Rejections/503 outages keep retrying with exponential backoff until the endpoint recovers.
   */
  async processDepartmentWebhookJob(job: { deliveryId: string }, traceId: string) {
    const deliv = await this.db.departmentDelivery.findUnique({ where: { id: job.deliveryId } });
    if (!deliv || deliv.status === 'DELIVERED') return;

    const sub = await this.db.departmentSubscription.findUnique({ where: { deptId: deliv.deptId } });
    if (!sub || !sub.active) return;

    const effectiveNow = await clockNow();
    const timestamp = String(Math.floor(effectiveNow.getTime() / 1000));
    const rawBody = JSON.stringify(deliv.payload);
    const signature = crypto
      .createHmac('sha256', sub.hmacSecret)
      .update(`${timestamp}.${rawBody}`)
      .digest('hex');

    const resp = await fetch(sub.webhookUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-trace-id': traceId,
        'x-parikshahub-timestamp': timestamp,
        'x-parikshahub-signature': signature,
      },
      body: rawBody,
    });

    if (!resp.ok) {
      const errText = await resp.text();
      await this.db.departmentDelivery.update({
        where: { id: deliv.id },
        data: { attemptCount: { increment: 1 }, lastError: `HTTP ${resp.status}: ${errText}` },
      });
      logError(SERVICE_NAME, traceId, `Department ${deliv.deptId} delivery deferred (${resp.status})`);
      throw new Error(`Department webhook failed (${resp.status}): ${errText}`);
    }

    await this.db.departmentDelivery.update({
      where: { id: deliv.id },
      data: {
        status: 'DELIVERED',
        deliveredAt: effectiveNow,
        attemptCount: { increment: 1 },
        lastError: null,
      },
    });
  }

  async listMyNotifications(userId: string) {
    return this.db.notificationDispatch.findMany({
      where: { recipientId: userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async listDepartmentDeliveries(deptId: string) {
    return this.db.departmentDelivery.findMany({
      where: { deptId },
      orderBy: { createdAt: 'desc' },
    });
  }
}
