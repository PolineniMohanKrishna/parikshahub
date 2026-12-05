import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  CreateBucketCommand,
  HeadBucketCommand,
} from '@aws-sdk/client-s3';
import { getConfig } from './env';

export interface ObjectStore {
  putObject(key: string, body: Buffer, contentType?: string): Promise<{ etag: string }>;
  getObject(key: string): Promise<Buffer | null>;
  exists(key: string): Promise<boolean>;
}

class S3ObjectStore implements ObjectStore {
  private client: S3Client;
  private bucket: string;
  private bucketChecked = false;

  constructor() {
    const cfg = getConfig();
    this.bucket = cfg.s3Bucket;
    this.client = new S3Client({
      region: cfg.s3Region,
      endpoint: cfg.s3Endpoint,
      forcePathStyle: true,
      credentials: {
        accessKeyId: cfg.s3AccessKey,
        secretAccessKey: cfg.s3SecretKey,
      },
    });
  }

  private async ensureBucket() {
    if (this.bucketChecked) return;
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch {
      try {
        await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
      } catch {
        // Concurrent bucket creation is safe to ignore
      }
    }
    this.bucketChecked = true;
  }

  async putObject(key: string, body: Buffer, contentType = 'application/octet-stream'): Promise<{ etag: string }> {
    await this.ensureBucket();
    const res = await this.client.send(new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
    }));
    return { etag: res.ETag || crypto.createHash('md5').update(body).digest('hex') };
  }

  async getObject(key: string): Promise<Buffer | null> {
    await this.ensureBucket();
    try {
      const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      if (!res.Body) return null;
      const chunks: Uint8Array[] = [];
      for await (const chunk of res.Body as AsyncIterable<Uint8Array>) {
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    } catch {
      return null;
    }
  }

  async exists(key: string): Promise<boolean> {
    await this.ensureBucket();
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return true;
    } catch {
      return false;
    }
  }
}

class LocalObjectStore implements ObjectStore {
  private baseDir: string;

  constructor() {
    const cfg = getConfig();
    this.baseDir = path.resolve(process.cwd(), cfg.localStorageDir);
  }

  private resolveKey(key: string): string {
    const safe = key.replace(/^\/+/, '').replace(/\.\./g, '_');
    return path.join(this.baseDir, safe);
  }

  async putObject(key: string, body: Buffer): Promise<{ etag: string }> {
    const fullPath = this.resolveKey(key);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, body);
    const etag = crypto.createHash('md5').update(body).digest('hex');
    return { etag };
  }

  async getObject(key: string): Promise<Buffer | null> {
    const fullPath = this.resolveKey(key);
    try {
      return await fs.readFile(fullPath);
    } catch {
      return null;
    }
  }

  async exists(key: string): Promise<boolean> {
    const fullPath = this.resolveKey(key);
    try {
      await fs.access(fullPath);
      return true;
    } catch {
      return false;
    }
  }
}

let cachedStore: ObjectStore | null = null;

export function getObjectStore(): ObjectStore {
  if (!cachedStore) {
    const cfg = getConfig();
    cachedStore = cfg.storageDriver === 's3' ? new S3ObjectStore() : new LocalObjectStore();
  }
  return cachedStore;
}
