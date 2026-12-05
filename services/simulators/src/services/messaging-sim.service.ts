import crypto from 'crypto';
import { generateId, logInfo } from '@parikshahub/shared';
import { SimHttpError } from './payment-gateway.service';

const SERVICE_NAME = 'simulators-service';

export interface MessagingFaultConfig {
  sms: {
    rateLimitPerSec: number;
    silentDropRate: number;
    dropRecipients: string[];
  };
  whatsapp: {
    receiptDelayMs: number;
  };
  departments: Record<string, { down: boolean; secret?: string }>;
}

export interface MessagingFaultPatch {
  sms?: Partial<MessagingFaultConfig['sms']>;
  whatsapp?: Partial<MessagingFaultConfig['whatsapp']>;
  departments?: Record<string, { down: boolean; secret?: string }>;
}

interface SmsRecord {
  messageId: string;
  recipient: string;
  body: string;
  referenceKey: string;
  delivered: boolean;
  sentAt: string;
}

interface WhatsAppRecord {
  messageId: string;
  recipient: string;
  body: string;
  referenceKey: string;
  receiptSent: boolean;
  sentAt: string;
}

interface DeptDeliveryRecord {
  deliveryId: string;
  deptId: string;
  eventId: string;
  eventType: string;
  signature: string;
  timestamp: string;
  verified: boolean;
  payload: unknown;
  receivedAt: string;
}

export class MessagingSimService {
  private readonly faults: MessagingFaultConfig = {
    sms: {
      rateLimitPerSec: 100,
      silentDropRate: 0.02,
      dropRecipients: [],
    },
    whatsapp: {
      receiptDelayMs: 120,
    },
    departments: {},
  };

  private smsWindowTimestamps: number[] = [];
  private smsCounter = 0;
  private readonly smsById = new Map<string, SmsRecord>();
  private readonly whatsappSent: WhatsAppRecord[] = [];
  private readonly deptDeliveries = new Map<string, DeptDeliveryRecord[]>();

  getFaults(): MessagingFaultConfig {
    return this.faults;
  }

  updateFaults(patch: MessagingFaultPatch): MessagingFaultConfig {
    if (patch.sms) Object.assign(this.faults.sms, patch.sms);
    if (patch.whatsapp) Object.assign(this.faults.whatsapp, patch.whatsapp);
    if (patch.departments) {
      for (const [k, v] of Object.entries(patch.departments)) {
        this.faults.departments[k] = { ...(this.faults.departments[k] || { down: false }), ...v };
      }
    }
    return this.faults;
  }

  reset() {
    this.faults.sms = { rateLimitPerSec: 100, silentDropRate: 0.02, dropRecipients: [] };
    this.faults.whatsapp = { receiptDelayMs: 120 };
    this.faults.departments = {};
    this.smsWindowTimestamps = [];
    this.smsCounter = 0;
    this.smsById.clear();
    this.whatsappSent.length = 0;
    this.deptDeliveries.clear();
  }

  /**
   * Simulates an SMS vendor limited to `rateLimitPerSec` (default 100/s) that accepts messages
   * with HTTP 202 while silently dropping ~2% without returning an error.
   */
  sendSms(input: { recipient: string; body: string; referenceKey: string }, traceId: string) {
    const nowMs = Date.now();
    this.smsWindowTimestamps = this.smsWindowTimestamps.filter((ts) => nowMs - ts < 1000);
    if (this.smsWindowTimestamps.length >= this.faults.sms.rateLimitPerSec) {
      throw new SimHttpError(429, `SMS vendor rate limit (${this.faults.sms.rateLimitPerSec}/s) exceeded`);
    }
    this.smsWindowTimestamps.push(nowMs);

    this.smsCounter++;
    const messageId = generateId('sms');

    let dropped = this.faults.sms.dropRecipients.includes(input.recipient);
    if (!dropped && this.faults.sms.silentDropRate > 0) {
      const interval = Math.max(1, Math.round(1 / this.faults.sms.silentDropRate));
      if (this.faults.sms.silentDropRate >= 1 || this.smsCounter % interval === 0) {
        dropped = true;
      }
    }

    const record: SmsRecord = {
      messageId,
      recipient: input.recipient,
      body: input.body,
      referenceKey: input.referenceKey,
      delivered: !dropped,
      sentAt: new Date(nowMs).toISOString(),
    };
    this.smsById.set(messageId, record);

    logInfo(SERVICE_NAME, traceId, 'SMS vendor accepted request', {
      messageId,
      recipient: input.recipient,
      silentlyDropped: dropped,
    });

    // Vendor lies with 202 accepted even when silently dropped
    return { accepted: true, messageId };
  }

  getSmsReceipt(messageId: string) {
    const rec = this.smsById.get(messageId);
    if (!rec) {
      throw new SimHttpError(404, 'SMS messageId not found');
    }
    return { messageId: rec.messageId, accepted: true, delivered: rec.delivered };
  }

  listSms() {
    return [...this.smsById.values()];
  }

  /**
   * Reliable WhatsApp vendor whose delivery receipts arrive asynchronously late via callback.
   */
  sendWhatsApp(
    input: {
      recipient: string;
      body: string;
      referenceKey: string;
      receiptCallbackUrl?: string;
    },
    traceId: string
  ) {
    const messageId = generateId('wa');
    const rec: WhatsAppRecord = {
      messageId,
      recipient: input.recipient,
      body: input.body,
      referenceKey: input.referenceKey,
      receiptSent: false,
      sentAt: new Date().toISOString(),
    };
    this.whatsappSent.push(rec);

    if (input.receiptCallbackUrl) {
      const delay = Math.max(10, this.faults.whatsapp.receiptDelayMs);
      setTimeout(() => {
        rec.receiptSent = true;
        fetch(input.receiptCallbackUrl!, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-trace-id': traceId },
          body: JSON.stringify({
            messageId,
            recipient: input.recipient,
            referenceKey: input.referenceKey,
            status: 'DELIVERED',
            deliveredAt: new Date().toISOString(),
          }),
        }).catch(() => {});
      }, delay);
    }

    return { accepted: true, messageId };
  }

  listWhatsApp() {
    return this.whatsappSent;
  }

  /**
   * Simulates a recruiting department webhook receiver:
   * - Returns 503 if `departments[deptId].down === true` (24-hour server outage simulation).
   * - Validates HMAC-SHA256 `x-parikshahub-signature` over `${timestamp}.${rawBody}`.
   */
  receiveDepartmentWebhook(
    deptId: string,
    headers: { signature?: string; timestamp?: string },
    rawBody: string,
    parsedBody: any,
    traceId: string
  ) {
    const deptCfg = this.faults.departments[deptId];
    if (deptCfg?.down) {
      throw new SimHttpError(503, `Department ${deptId} endpoint is currently down`);
    }

    const secret = deptCfg?.secret || `dept-secret-${deptId}`;
    if (!headers.signature || !headers.timestamp) {
      throw new SimHttpError(401, 'Missing webhook signature or timestamp');
    }

    const expected = crypto
      .createHmac('sha256', secret)
      .update(`${headers.timestamp}.${rawBody}`)
      .digest('hex');

    const sigBuf = Buffer.from(headers.signature);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      throw new SimHttpError(401, 'Invalid HMAC signature');
    }

    const list = this.deptDeliveries.get(deptId) || [];
    const existing = list.find((d) => d.eventId === parsedBody.eventId);
    if (existing) {
      return { accepted: true, duplicate: true, deliveryId: existing.deliveryId };
    }

    const entry: DeptDeliveryRecord = {
      deliveryId: generateId('dlv'),
      deptId,
      eventId: String(parsedBody.eventId || ''),
      eventType: String(parsedBody.eventType || ''),
      signature: headers.signature,
      timestamp: headers.timestamp,
      verified: true,
      payload: parsedBody,
      receivedAt: new Date().toISOString(),
    };
    list.push(entry);
    this.deptDeliveries.set(deptId, list);

    logInfo(SERVICE_NAME, traceId, 'Department webhook verified & stored', {
      deptId,
      eventId: entry.eventId,
      eventType: entry.eventType,
    });
    return { accepted: true, duplicate: false, deliveryId: entry.deliveryId };
  }

  listDepartmentDeliveries(deptId: string) {
    return this.deptDeliveries.get(deptId) || [];
  }
}
