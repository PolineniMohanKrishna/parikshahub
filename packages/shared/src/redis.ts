import Redis from 'ioredis';
import { getConfig } from './env';

export interface CacheClient {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  del(key: string): Promise<void>;
  delByPrefix(prefix: string): Promise<void>;
  close(): Promise<void>;
}

class MemoryCacheClient implements CacheClient {
  private readonly store = new Map<string, { value: string; expiresAt: number }>();

  async get(key: string): Promise<string | null> {
    const item = this.store.get(key);
    if (!item) return null;
    if (Date.now() > item.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return item.value;
  }

  async set(key: string, value: string, ttlSeconds = 30): Promise<void> {
    this.store.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
  }

  async delByPrefix(prefix: string): Promise<void> {
    for (const k of this.store.keys()) {
      if (k.startsWith(prefix)) this.store.delete(k);
    }
  }

  async close(): Promise<void> {
    this.store.clear();
  }
}

class RedisCacheClient implements CacheClient {
  private readonly client: Redis;
  private readonly fallback = new MemoryCacheClient();
  private healthy = false;

  constructor(url: string) {
    this.client = new Redis(url, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
      retryStrategy: (times) => Math.min(times * 500, 5000),
    });
    this.client.on('ready', () => {
      this.healthy = true;
    });
    this.client.on('error', () => {
      this.healthy = false;
    });
    this.client.connect().catch(() => {});
  }

  async get(key: string): Promise<string | null> {
    if (!this.healthy) return this.fallback.get(key);
    try {
      return await this.client.get(key);
    } catch {
      return this.fallback.get(key);
    }
  }

  async set(key: string, value: string, ttlSeconds = 30): Promise<void> {
    await this.fallback.set(key, value, ttlSeconds);
    if (!this.healthy) return;
    try {
      await this.client.set(key, value, 'EX', ttlSeconds);
    } catch {
      // Fallback already populated
    }
  }

  async del(key: string): Promise<void> {
    await this.fallback.del(key);
    if (!this.healthy) return;
    await this.client.del(key).catch(() => {});
  }

  async delByPrefix(prefix: string): Promise<void> {
    await this.fallback.delByPrefix(prefix);
    if (!this.healthy) return;
    try {
      const keys = await this.client.keys(`${prefix}*`);
      if (keys.length > 0) await this.client.del(...keys);
    } catch {
      // Ignore best-effort invalidation failure
    }
  }

  async close(): Promise<void> {
    await this.fallback.close();
    await this.client.quit().catch(() => {});
  }
}

let singletonCache: CacheClient | null = null;

export function getCacheClient(): CacheClient {
  if (!singletonCache) {
    const cfg = getConfig();
    singletonCache = cfg.redisUrl ? new RedisCacheClient(cfg.redisUrl) : new MemoryCacheClient();
  }
  return singletonCache;
}
