import amqp, { Channel, ChannelModel, ConsumeMessage } from 'amqplib';
import { getConfig } from './env';
import { getInfraPool } from './pg-pool';
import { DomainEvent } from './events';
import { generateId, logError, logInfo } from './trace';

export class PermanentJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentJobError';
  }
}

export interface EnqueueOptions {
  priority?: 'high' | 'normal';
  delayMs?: number;
  maxAttempts?: number;
  traceId?: string;
}

export interface ConsumeOptions {
  prefetch?: number;
  pollMs?: number;
}

export interface JobEnvelope<T = unknown> {
  jobId: string;
  queue: string;
  payload: T;
  attempt: number;
  maxAttempts: number;
  priority: 'high' | 'normal';
  traceId: string;
}

export interface QueueStats {
  queue: string;
  pending: number;
  processing: number;
  dlq: number;
}

export interface Broker {
  enqueue<T>(queue: string, payload: T, options?: EnqueueOptions): Promise<string>;
  consumeQueue<T>(
    queue: string,
    handler: (job: JobEnvelope<T>) => Promise<void>,
    options?: ConsumeOptions
  ): Promise<{ stop: () => Promise<void> }>;
  publishEvent(event: DomainEvent): Promise<void>;
  subscribeEvents(
    consumerGroup: string,
    patterns: string[],
    handler: (event: DomainEvent) => Promise<void>,
    options?: ConsumeOptions
  ): Promise<{ stop: () => Promise<void> }>;
  getStats(): Promise<QueueStats[]>;
  getDlqMessages(queue: string): Promise<unknown[]>;
  close(): Promise<void>;
}

function matchPattern(pattern: string, eventType: string): boolean {
  if (pattern === '#' || pattern === '*') return true;
  if (pattern.endsWith('.*')) {
    const prefix = pattern.slice(0, -1);
    return eventType.startsWith(prefix);
  }
  return pattern === eventType;
}

class PgBroker implements Broker {
  private initialized = false;
  private initPromise: Promise<void> | null = null;
  private stopped = false;

  private async ensureSchema() {
    if (this.initialized) return;
    if (!this.initPromise) {
      this.initPromise = (async () => {
        const pool = getInfraPool();
        const client = await pool.connect();
        try {
          await client.query(`SELECT pg_advisory_lock(8123402);`);
          await client.query(`CREATE SCHEMA IF NOT EXISTS broker;`);
          await client.query(`
            CREATE TABLE IF NOT EXISTS broker.queue_jobs (
              id TEXT PRIMARY KEY,
              queue TEXT NOT NULL,
              payload JSONB NOT NULL,
              priority INT NOT NULL DEFAULT 0,
              attempt INT NOT NULL DEFAULT 0,
              max_attempts INT NOT NULL DEFAULT 5,
              trace_id TEXT NOT NULL,
              status TEXT NOT NULL DEFAULT 'PENDING',
              available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
              locked_until TIMESTAMPTZ,
              last_error TEXT,
              created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
              updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
            );
          `);
          await client.query(`
            CREATE INDEX IF NOT EXISTS idx_queue_jobs_poll
            ON broker.queue_jobs (queue, status, priority DESC, available_at ASC);
          `);
          await client.query(`
            CREATE TABLE IF NOT EXISTS broker.event_subscriptions (
              consumer_group TEXT NOT NULL,
              pattern TEXT NOT NULL,
              PRIMARY KEY (consumer_group, pattern)
            );
          `);
          await client.query(`
            CREATE TABLE IF NOT EXISTS broker.event_deliveries (
              id TEXT PRIMARY KEY,
              consumer_group TEXT NOT NULL,
              event_id TEXT NOT NULL,
              event_type TEXT NOT NULL,
              event_version INT NOT NULL,
              payload JSONB NOT NULL,
              attempt INT NOT NULL DEFAULT 0,
              max_attempts INT NOT NULL DEFAULT 5,
              status TEXT NOT NULL DEFAULT 'PENDING',
              available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
              locked_until TIMESTAMPTZ,
              last_error TEXT,
              created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
              UNIQUE (consumer_group, event_id)
            );
          `);
          await client.query(`
            CREATE INDEX IF NOT EXISTS idx_event_deliveries_poll
            ON broker.event_deliveries (consumer_group, status, available_at ASC);
          `);
          this.initialized = true;
        } finally {
          await client.query(`SELECT pg_advisory_unlock(8123402);`).catch(() => {});
          client.release();
        }
      })();
    }
    await this.initPromise;
  }

  private ns(name: string): string {
    const prefix = process.env.BROKER_NAMESPACE || '';
    return prefix ? `${prefix}${name}` : name;
  }

  private stripNs(name: string): string {
    const prefix = process.env.BROKER_NAMESPACE || '';
    return prefix && name.startsWith(prefix) ? name.slice(prefix.length) : name;
  }

  async enqueue<T>(queue: string, payload: T, options: EnqueueOptions = {}): Promise<string> {
    await this.ensureSchema();
    const jobId = generateId('job');
    const namespacedQueue = this.ns(queue);
    const priorityVal = options.priority === 'high' ? 10 : 0;
    const availableAt = new Date(Date.now() + (options.delayMs || 0));
    const pool = getInfraPool();
    await pool.query(
      `INSERT INTO broker.queue_jobs (id, queue, payload, priority, attempt, max_attempts, trace_id, status, available_at)
       VALUES ($1, $2, $3::jsonb, $4, 0, $5, $6, 'PENDING', $7)`,
      [
        jobId,
        namespacedQueue,
        JSON.stringify(payload),
        priorityVal,
        options.maxAttempts ?? 5,
        options.traceId || generateId('trc'),
        availableAt,
      ]
    );
    return jobId;
  }

  async consumeQueue<T>(
    queue: string,
    handler: (job: JobEnvelope<T>) => Promise<void>,
    options: ConsumeOptions = {}
  ): Promise<{ stop: () => Promise<void> }> {
    await this.ensureSchema();
    const namespacedQueue = this.ns(queue);
    const prefetch = options.prefetch ?? 5;
    const pollMs = options.pollMs ?? 120;
    const lockSeconds = Number(process.env.BROKER_LOCK_SECONDS || 30);
    let active = true;
    let inFlight = 0;

    const tick = async () => {
      if (!active || this.stopped) return;
      if (inFlight >= prefetch) return;
      const slots = prefetch - inFlight;
      const pool = getInfraPool();
      const client = await pool.connect();
      let rows: any[] = [];
      try {
        await client.query('BEGIN');
        // Claim PENDING jobs or expired PROCESSING leases (crashed workers) atomically via SKIP LOCKED
        const res = await client.query(
          `WITH picked AS (
             SELECT id FROM broker.queue_jobs
             WHERE queue = $1
               AND (
                 (status = 'PENDING' AND available_at <= NOW())
                 OR (status = 'PROCESSING' AND locked_until <= NOW())
               )
             ORDER BY priority DESC, available_at ASC, created_at ASC
             LIMIT $2
             FOR UPDATE SKIP LOCKED
           )
           UPDATE broker.queue_jobs q
           SET status = 'PROCESSING',
               attempt = q.attempt + 1,
               locked_until = NOW() + ($3 || ' seconds')::interval,
               updated_at = NOW()
           FROM picked
           WHERE q.id = picked.id
           RETURNING q.*`,
          [namespacedQueue, slots, String(lockSeconds)]
        );
        await client.query('COMMIT');
        rows = res.rows;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        logError('pg-broker', 'broker', `Error polling queue ${queue}`, err);
      } finally {
        client.release();
      }

      for (const row of rows) {
        inFlight++;
        (async () => {
          const envelope: JobEnvelope<T> = {
            jobId: row.id,
            queue: row.queue,
            payload: row.payload as T,
            attempt: Number(row.attempt),
            maxAttempts: Number(row.max_attempts),
            priority: Number(row.priority) >= 10 ? 'high' : 'normal',
            traceId: row.trace_id,
          };
          try {
            await handler(envelope);
            await pool.query(
              `UPDATE broker.queue_jobs SET status = 'DONE', updated_at = NOW() WHERE id = $1`,
              [row.id]
            );
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            const isPermanent = err instanceof PermanentJobError || envelope.attempt >= envelope.maxAttempts;
            if (isPermanent) {
              await pool.query(
                `UPDATE broker.queue_jobs SET status = 'DLQ', last_error = $2, updated_at = NOW() WHERE id = $1`,
                [row.id, msg]
              );
              logError('pg-broker', envelope.traceId, `Job ${row.id} moved to DLQ on ${queue}: ${msg}`);
            } else {
              // Exponential retry backoff (200ms, 400ms, ..., capped at 10s) before releasing to another worker
              const backoffMs = Math.min(10000, 200 * Math.pow(2, envelope.attempt - 1));
              await pool.query(
                `UPDATE broker.queue_jobs
                 SET status = 'PENDING',
                     available_at = NOW() + ($2 || ' milliseconds')::interval,
                     locked_until = NULL,
                     last_error = $3,
                     updated_at = NOW()
                 WHERE id = $1`,
                [row.id, String(backoffMs), msg]
              );
            }
          } finally {
            inFlight--;
          }
        })();
      }
    };

    const timer = setInterval(() => {
      void tick();
    }, pollMs);
    void tick();

    return {
      stop: async () => {
        active = false;
        clearInterval(timer);
      },
    };
  }

  async publishEvent(event: DomainEvent): Promise<void> {
    await this.ensureSchema();
    const pool = getInfraPool();
    const prefix = process.env.BROKER_NAMESPACE || '';
    const subsRes = await pool.query(`SELECT DISTINCT consumer_group, pattern FROM broker.event_subscriptions`);
    const matchedGroups = new Set<string>();
    for (const row of subsRes.rows) {
      const grp = String(row.consumer_group);
      // Keep namespaced test consumers isolated from default dev/prod consumers
      if (prefix ? !grp.startsWith(prefix) : grp.startsWith('itest_')) continue;
      if (matchPattern(row.pattern, event.eventType)) {
        matchedGroups.add(grp);
      }
    }
    for (const group of matchedGroups) {
      await pool.query(
        `INSERT INTO broker.event_deliveries
         (id, consumer_group, event_id, event_type, event_version, payload, status, available_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'PENDING', NOW())
         ON CONFLICT (consumer_group, event_id) DO NOTHING`,
        [
          generateId('evd'),
          group,
          event.eventId,
          event.eventType,
          event.version,
          JSON.stringify(event),
        ]
      );
    }
  }

  async subscribeEvents(
    consumerGroup: string,
    patterns: string[],
    handler: (event: DomainEvent) => Promise<void>,
    options: ConsumeOptions = {}
  ): Promise<{ stop: () => Promise<void> }> {
    await this.ensureSchema();
    const namespacedGroup = this.ns(consumerGroup);
    const pool = getInfraPool();
    for (const pattern of patterns) {
      await pool.query(
        `INSERT INTO broker.event_subscriptions (consumer_group, pattern)
         VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [namespacedGroup, pattern]
      );
    }

    const prefetch = options.prefetch ?? 5;
    const pollMs = options.pollMs ?? 120;
    let active = true;
    let inFlight = 0;

    const tick = async () => {
      if (!active || this.stopped) return;
      if (inFlight >= prefetch) return;
      const slots = prefetch - inFlight;
      const client = await pool.connect();
      let rows: any[] = [];
      try {
        await client.query('BEGIN');
        // Claim PENDING jobs or expired PROCESSING leases (crashed workers) atomically via SKIP LOCKED
        const res = await client.query(
          `WITH picked AS (
             SELECT id FROM broker.event_deliveries
             WHERE consumer_group = $1
               AND (
                 (status = 'PENDING' AND available_at <= NOW())
                 OR (status = 'PROCESSING' AND locked_until <= NOW())
               )
             ORDER BY created_at ASC
             LIMIT $2
             FOR UPDATE SKIP LOCKED
           )
           UPDATE broker.event_deliveries e
           SET status = 'PROCESSING',
               attempt = e.attempt + 1,
               locked_until = NOW() + INTERVAL '30 seconds'
           FROM picked
           WHERE e.id = picked.id
           RETURNING e.*`,
          [namespacedGroup, slots]
        );
        await client.query('COMMIT');
        rows = res.rows;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        logError('pg-broker', 'broker', `Error polling events for ${consumerGroup}`, err);
      } finally {
        client.release();
      }

      for (const row of rows) {
        inFlight++;
        (async () => {
          const event = row.payload as DomainEvent;
          try {
            await handler(event);
            await pool.query(
              `UPDATE broker.event_deliveries SET status = 'DONE' WHERE id = $1`,
              [row.id]
            );
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            const attempt = Number(row.attempt);
            const maxAttempts = Number(row.max_attempts);
            if (err instanceof PermanentJobError || attempt >= maxAttempts) {
              await pool.query(
                `UPDATE broker.event_deliveries SET status = 'DLQ', last_error = $2 WHERE id = $1`,
                [row.id, msg]
              );
              logError('pg-broker', event.traceId || 'broker', `Event ${row.event_id} moved to DLQ for ${consumerGroup}: ${msg}`);
            } else {
              const backoffMs = Math.min(10000, 200 * Math.pow(2, attempt - 1));
              await pool.query(
                `UPDATE broker.event_deliveries
                 SET status = 'PENDING',
                     available_at = NOW() + ($2 || ' milliseconds')::interval,
                     locked_until = NULL,
                     last_error = $3
                 WHERE id = $1`,
                [row.id, String(backoffMs), msg]
              );
            }
          } finally {
            inFlight--;
          }
        })();
      }
    };

    const timer = setInterval(() => {
      void tick();
    }, pollMs);
    void tick();

    return {
      stop: async () => {
        active = false;
        clearInterval(timer);
      },
    };
  }

  async getStats(): Promise<QueueStats[]> {
    await this.ensureSchema();
    const prefix = process.env.BROKER_NAMESPACE || '';
    const res = prefix
      ? await getInfraPool().query(
          `SELECT queue,
                  COUNT(*) FILTER (WHERE status = 'PENDING')::int AS pending,
                  COUNT(*) FILTER (WHERE status = 'PROCESSING')::int AS processing,
                  COUNT(*) FILTER (WHERE status = 'DLQ')::int AS dlq
           FROM broker.queue_jobs
           WHERE queue LIKE $1
           GROUP BY queue
           ORDER BY queue`,
          [`${prefix}%`]
        )
      : await getInfraPool().query(`
          SELECT queue,
                 COUNT(*) FILTER (WHERE status = 'PENDING')::int AS pending,
                 COUNT(*) FILTER (WHERE status = 'PROCESSING')::int AS processing,
                 COUNT(*) FILTER (WHERE status = 'DLQ')::int AS dlq
          FROM broker.queue_jobs
          WHERE queue NOT LIKE 'itest_%'
          GROUP BY queue
          ORDER BY queue
        `);
    return res.rows.map((r) => ({ ...r, queue: this.stripNs(r.queue) }));
  }

  async getDlqMessages(queue: string): Promise<unknown[]> {
    await this.ensureSchema();
    const res = await getInfraPool().query(
      `SELECT id, queue, payload, attempt, trace_id, last_error, created_at
       FROM broker.queue_jobs
       WHERE queue = $1 AND status = 'DLQ'
       ORDER BY created_at DESC LIMIT 100`,
      [this.ns(queue)]
    );
    return res.rows;
  }

  async close(): Promise<void> {
    this.stopped = true;
  }
}

class AmqpBroker implements Broker {
  private conn: ChannelModel | null = null;
  private ch: Channel | null = null;
  private readonly exchange = 'parikshahub.events';
  private readonly dlx = 'parikshahub.dlx';

  private async getChannel(): Promise<Channel> {
    if (this.ch) return this.ch;
    const cfg = getConfig();
    this.conn = await amqp.connect(cfg.rabbitmqUrl);
    this.ch = await this.conn.createChannel();
    await this.ch.assertExchange(this.exchange, 'topic', { durable: true });
    await this.ch.assertExchange(this.dlx, 'direct', { durable: true });
    return this.ch;
  }

  private async ensureQueue(ch: Channel, queue: string) {
    const dlq = `${queue}.dlq`;
    await ch.assertQueue(dlq, { durable: true });
    await ch.bindQueue(dlq, this.dlx, dlq);
    await ch.assertQueue(queue, {
      durable: true,
      arguments: {
        'x-max-priority': 10,
        'x-dead-letter-exchange': this.dlx,
        'x-dead-letter-routing-key': dlq,
      },
    });
  }

  async enqueue<T>(queue: string, payload: T, options: EnqueueOptions = {}): Promise<string> {
    const ch = await this.getChannel();
    await this.ensureQueue(ch, queue);
    const jobId = generateId('job');
    const envelope: JobEnvelope<T> = {
      jobId,
      queue,
      payload,
      attempt: 0,
      maxAttempts: options.maxAttempts ?? 5,
      priority: options.priority || 'normal',
      traceId: options.traceId || generateId('trc'),
    };
    ch.sendToQueue(queue, Buffer.from(JSON.stringify(envelope)), {
      persistent: true,
      priority: options.priority === 'high' ? 10 : 1,
      messageId: jobId,
      headers: { 'x-trace-id': envelope.traceId },
    });
    return jobId;
  }

  async consumeQueue<T>(
    queue: string,
    handler: (job: JobEnvelope<T>) => Promise<void>,
    options: ConsumeOptions = {}
  ): Promise<{ stop: () => Promise<void> }> {
    const ch = await this.getChannel();
    await this.ensureQueue(ch, queue);
    await ch.prefetch(options.prefetch ?? 5);
    const { consumerTag } = await ch.consume(queue, async (msg: ConsumeMessage | null) => {
      if (!msg) return;
      const envelope = JSON.parse(msg.content.toString()) as JobEnvelope<T>;
      envelope.attempt += 1;
      try {
        await handler(envelope);
        ch.ack(msg);
      } catch (err) {
        if (err instanceof PermanentJobError || envelope.attempt >= envelope.maxAttempts) {
          logError('amqp-broker', envelope.traceId, `Sending job ${envelope.jobId} to DLQ on ${queue}`, err);
          ch.nack(msg, false, false);
        } else {
          const backoff = Math.min(5000, 200 * Math.pow(2, envelope.attempt - 1));
          setTimeout(() => {
            ch.sendToQueue(queue, Buffer.from(JSON.stringify(envelope)), {
              persistent: true,
              priority: envelope.priority === 'high' ? 10 : 1,
            });
            ch.ack(msg);
          }, backoff);
        }
      }
    });
    return {
      stop: async () => {
        await ch.cancel(consumerTag).catch(() => {});
      },
    };
  }

  async publishEvent(event: DomainEvent): Promise<void> {
    const ch = await this.getChannel();
    ch.publish(this.exchange, event.eventType, Buffer.from(JSON.stringify(event)), {
      persistent: true,
      messageId: event.eventId,
      headers: { 'x-trace-id': event.traceId, 'x-event-version': event.version },
    });
  }

  async subscribeEvents(
    consumerGroup: string,
    patterns: string[],
    handler: (event: DomainEvent) => Promise<void>,
    options: ConsumeOptions = {}
  ): Promise<{ stop: () => Promise<void> }> {
    const ch = await this.getChannel();
    const queueName = `ev.${consumerGroup}`;
    await this.ensureQueue(ch, queueName);
    for (const p of patterns) {
      await ch.bindQueue(queueName, this.exchange, p);
    }
    await ch.prefetch(options.prefetch ?? 5);
    const { consumerTag } = await ch.consume(queueName, async (msg: ConsumeMessage | null) => {
      if (!msg) return;
      const event = JSON.parse(msg.content.toString()) as DomainEvent;
      const attempts = Number(msg.properties.headers?.['x-attempt'] || 0) + 1;
      try {
        await handler(event);
        ch.ack(msg);
      } catch (err) {
        if (err instanceof PermanentJobError || attempts >= 5) {
          ch.nack(msg, false, false);
        } else {
          const backoff = Math.min(5000, 200 * Math.pow(2, attempts - 1));
          setTimeout(() => {
            ch.sendToQueue(queueName, msg.content, {
              persistent: true,
              headers: { ...msg.properties.headers, 'x-attempt': attempts },
            });
            ch.ack(msg);
          }, backoff);
        }
      }
    });
    return {
      stop: async () => {
        await ch.cancel(consumerTag).catch(() => {});
      },
    };
  }

  async getStats(): Promise<QueueStats[]> {
    return [];
  }

  async getDlqMessages(_queue: string): Promise<unknown[]> {
    return [];
  }

  async close(): Promise<void> {
    await this.ch?.close().catch(() => {});
    await this.conn?.close().catch(() => {});
    this.ch = null;
    this.conn = null;
    logInfo('amqp-broker', 'broker', 'Closed AMQP connection');
  }
}

let brokerInstance: Broker | null = null;

export function getBroker(): Broker {
  if (!brokerInstance) {
    const cfg = getConfig();
    brokerInstance = cfg.brokerDriver === 'amqp' ? new AmqpBroker() : new PgBroker();
  }
  return brokerInstance;
}
