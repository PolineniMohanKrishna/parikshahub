import { DomainEvent } from './events';
import { getBroker } from './broker';
import { generateId, logError } from './trace';

export interface OutboxRecordInput {
  eventType: string;
  version?: number;
  traceId: string;
  producer: string;
  aggregateId: string;
  payload: unknown;
}

export function buildDomainEvent(input: OutboxRecordInput, occurredAt?: Date): DomainEvent {
  return {
    eventId: generateId('evt'),
    eventType: input.eventType,
    version: input.version ?? 1,
    traceId: input.traceId,
    occurredAt: (occurredAt ?? new Date()).toISOString(),
    producer: input.producer,
    aggregateId: input.aggregateId,
    payload: input.payload,
  };
}

export interface OutboxTransactionClient {
  outboxEvent: {
    create(args: any): Promise<any>;
  };
}

/**
 * Records a domain event inside the active database transaction so business state
 * and outbox events always commit or roll back together.
 */
export async function writeOutboxEvent(
  tx: OutboxTransactionClient,
  input: OutboxRecordInput,
  occurredAt?: Date
): Promise<DomainEvent> {
  const prefix = process.env.BROKER_NAMESPACE || '';
  const namespacedInput = prefix ? { ...input, producer: `${prefix}${input.producer}` } : input;
  const evt = buildDomainEvent(namespacedInput, occurredAt);
  await tx.outboxEvent.create({
    data: {
      id: evt.eventId,
      eventType: evt.eventType,
      version: evt.version,
      traceId: evt.traceId,
      producer: evt.producer,
      aggregateId: evt.aggregateId,
      payload: evt.payload as any,
      occurredAt: new Date(evt.occurredAt),
    },
  });
  return evt;
}

export interface OutboxPrismaDelegate {
  outboxEvent: {
    findMany(args: any): Promise<any[]>;
    update(args: any): Promise<any>;
  };
}

/**
 * Transactional outbox relay: polls unpublished rows written inside DB transactions
 * and forwards them to the broker, marking `publishedAt` so state and events never diverge on crash.
 */
export function startOutboxRelay(
  serviceName: string,
  prisma: OutboxPrismaDelegate,
  intervalMs = 150
): { stop: () => void } {
  let active = true;
  let running = false;

  const tick = async () => {
    if (!active || running) return;
    running = true;
    try {
      const prefix = process.env.BROKER_NAMESPACE || '';
      const pending = await prisma.outboxEvent.findMany({
        where: {
          publishedAt: null,
          ...(prefix
            ? { producer: { startsWith: prefix } }
            : { NOT: { producer: { startsWith: 'itest_' } } }),
        },
        orderBy: { createdAt: 'asc' },
        take: 100,
      });
      if (pending.length === 0) return;

      const broker = getBroker();
      for (const row of pending) {
        const evt: DomainEvent = {
          eventId: row.id,
          eventType: row.eventType,
          version: row.version,
          traceId: row.traceId,
          occurredAt: new Date(row.occurredAt || row.createdAt).toISOString(),
          producer: row.producer,
          aggregateId: row.aggregateId,
          payload: row.payload,
        };
        await broker.publishEvent(evt);
        await prisma.outboxEvent.update({
          where: { id: row.id },
          data: { publishedAt: new Date() },
        });
      }
    } catch (err) {
      logError(serviceName, 'outbox-relay', 'Failed relaying outbox batch', err);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => {
    void tick();
  }, intervalMs);
  void tick();

  return {
    stop: () => {
      active = false;
      clearInterval(timer);
    },
  };
}
