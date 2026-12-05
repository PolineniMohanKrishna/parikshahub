import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

const rootEnv = path.resolve(__dirname, '../../../.env');
if (fs.existsSync(rootEnv)) {
  dotenv.config({ path: rootEnv });
}
dotenv.config();

export interface ServiceConfig {
  databaseUrl: string;
  jwtSecret: string;
  brokerDriver: 'amqp' | 'pg';
  storageDriver: 's3' | 'local';
  rabbitmqUrl: string;
  s3Endpoint: string;
  s3Bucket: string;
  s3AccessKey: string;
  s3SecretKey: string;
  s3Region: string;
  localStorageDir: string;
  ports: {
    gateway: number;
    applications: number;
    allocation: number;
    scoring: number;
    simulators: number;
  };
  urls: {
    gateway: string;
    applications: string;
    allocation: string;
    scoring: string;
    simulators: string;
  };
}

export function getConfig(): ServiceConfig {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL environment variable is required');
  }
  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret || jwtSecret.length < 16) {
    throw new Error('JWT_SECRET environment variable is required (min 16 characters)');
  }
  return {
    databaseUrl,
    jwtSecret,
    brokerDriver: process.env.BROKER_DRIVER === 'amqp' ? 'amqp' : 'pg',
    storageDriver: process.env.STORAGE_DRIVER === 's3' ? 's3' : 'local',
    rabbitmqUrl: process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672',
    s3Endpoint: process.env.S3_ENDPOINT || 'http://localhost:9000',
    s3Bucket: process.env.S3_BUCKET || 'parikshahub',
    s3AccessKey: process.env.S3_ACCESS_KEY || 'minioadmin',
    s3SecretKey: process.env.S3_SECRET_KEY || 'minioadmin',
    s3Region: process.env.S3_REGION || 'us-east-1',
    localStorageDir: process.env.LOCAL_STORAGE_DIR || '.local-storage',
    ports: {
      gateway: Number(process.env.GATEWAY_PORT || 4000),
      applications: Number(process.env.APPLICATIONS_PORT || 4001),
      allocation: Number(process.env.ALLOCATION_PORT || 4002),
      scoring: Number(process.env.SCORING_PORT || 4003),
      simulators: Number(process.env.SIMULATORS_PORT || 4006),
    },
    urls: {
      gateway: process.env.GATEWAY_URL || 'http://localhost:4000',
      applications: process.env.APPLICATIONS_URL || 'http://localhost:4001',
      allocation: process.env.ALLOCATION_URL || 'http://localhost:4002',
      scoring: process.env.SCORING_URL || 'http://localhost:4003',
      simulators: process.env.SIMULATORS_URL || 'http://localhost:4006',
    },
  };
}

export function schemaDbUrl(baseUrl: string, schema: string): string {
  const url = new URL(baseUrl);
  url.searchParams.set('schema', schema);
  return url.toString();
}
