import { generateId, logInfo } from '@parikshahub/shared';
import { CreateOrderDto, PayOrderDto, UpdateFaultsDto } from '../dto/simulators.dto';

const SERVICE_NAME = 'simulators-service';

export class SimHttpError extends Error {
  constructor(public readonly statusCode: number, message: string) {
    super(message);
    this.name = 'SimHttpError';
  }
}

export interface SimulatorFaults {
  payment: {
    timeoutOnCallback: boolean;
    duplicateCallbackCount: number;
    lateCallbackDelayMs: number;
    callbackMismatchFail: boolean;
  };
}

interface GatewayOrder {
  orderId: string;
  idempotencyKey: string;
  amount: number;
  purpose: string;
  referenceId: string;
  callbackUrl: string;
  status: 'PENDING' | 'PAID' | 'FAILED';
  gatewayPaymentId?: string;
  chargeCount: number;
  callbacksSent: number;
}

export class PaymentGatewaySimService {
  private readonly faults: SimulatorFaults = {
    payment: {
      timeoutOnCallback: false,
      duplicateCallbackCount: 1,
      lateCallbackDelayMs: 0,
      callbackMismatchFail: false,
    },
  };

  private readonly ordersById = new Map<string, GatewayOrder>();
  private readonly ordersByIdemp = new Map<string, GatewayOrder>();

  getFaults(): SimulatorFaults {
    return this.faults;
  }

  updateFaults(dto: UpdateFaultsDto): SimulatorFaults {
    if (dto.payment) {
      Object.assign(this.faults.payment, dto.payment);
    }
    return this.faults;
  }

  resetFaults(): SimulatorFaults {
    this.faults.payment = {
      timeoutOnCallback: false,
      duplicateCallbackCount: 1,
      lateCallbackDelayMs: 0,
      callbackMismatchFail: false,
    };
    return this.faults;
  }

  createOrder(dto: CreateOrderDto) {
    const existing = this.ordersByIdemp.get(dto.idempotencyKey);
    if (existing) {
      return { orderId: existing.orderId, status: existing.status, existing: true };
    }
    const order: GatewayOrder = {
      orderId: generateId('ord'),
      idempotencyKey: dto.idempotencyKey,
      amount: dto.amount,
      purpose: dto.purpose,
      referenceId: dto.referenceId,
      callbackUrl: dto.callbackUrl,
      status: 'PENDING',
      chargeCount: 0,
      callbacksSent: 0,
    };
    this.ordersById.set(order.orderId, order);
    this.ordersByIdemp.set(dto.idempotencyKey, order);
    return { orderId: order.orderId, status: order.status, existing: false };
  }

  getOrderStatus(orderId: string) {
    const order = this.ordersById.get(orderId);
    if (!order) {
      throw new SimHttpError(404, 'Order not found');
    }
    return {
      orderId: order.orderId,
      status: order.status,
      gatewayPaymentId: order.gatewayPaymentId,
      chargeCount: order.chargeCount,
      callbacksSent: order.callbacksSent,
    };
  }

  async payOrder(orderId: string, dto: PayOrderDto, traceId: string) {
    const order = this.ordersById.get(orderId);
    if (!order) {
      throw new SimHttpError(404, 'Order not found');
    }

    if (order.status !== 'PAID') {
      order.status = 'PAID';
      order.gatewayPaymentId = generateId('pay');
      order.chargeCount += 1;
    }

    const sendCallback = async (reportedStatus: 'PAID' | 'FAILED') => {
      try {
        order.callbacksSent += 1;
        await fetch(order.callbackUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-trace-id': traceId },
          body: JSON.stringify({
            gatewayOrderId: order.orderId,
            gatewayPaymentId: order.gatewayPaymentId,
            status: reportedStatus,
            idempotencyKey: order.idempotencyKey,
          }),
        });
      } catch (err) {
        logInfo(SERVICE_NAME, traceId, 'Callback delivery failed (simulated timeout/error)', {
          orderId: order.orderId,
          error: String(err),
        });
      }
    };

    const overrideTimeout = dto.timeoutOnCallback ?? this.faults.payment.timeoutOnCallback;
    const overrideDupCount = dto.duplicateCallbackCount ?? this.faults.payment.duplicateCallbackCount;
    const overrideDelayMs = dto.lateCallbackDelayMs ?? this.faults.payment.lateCallbackDelayMs;
    const mismatchFail = dto.callbackMismatchFail ?? this.faults.payment.callbackMismatchFail;
    const reportedStatus: 'PAID' | 'FAILED' = mismatchFail ? 'FAILED' : 'PAID';

    if (!overrideTimeout) {
      const count = Math.max(1, Number(overrideDupCount));
      for (let i = 0; i < count; i++) {
        if (i > 0 && overrideDelayMs > 0) {
          setTimeout(() => {
            void sendCallback(reportedStatus);
          }, overrideDelayMs);
        } else {
          await sendCallback(reportedStatus);
        }
      }
    } else if (overrideDupCount > 0 && overrideDelayMs > 0) {
      for (let i = 0; i < overrideDupCount; i++) {
        setTimeout(() => {
          void sendCallback(reportedStatus);
        }, overrideDelayMs + i * 50);
      }
    }

    return {
      orderId: order.orderId,
      status: order.status,
      gatewayPaymentId: order.gatewayPaymentId,
      chargeCount: order.chargeCount,
      callbacksSent: order.callbacksSent,
      simulatedTimeout: Boolean(overrideTimeout),
    };
  }
}
