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
  applicationsPort: number;
  storageDriver: 's3' | 'local';
  s3Endpoint: string;
  s3Bucket: string;
  s3AccessKey: string;
  s3SecretKey: string;
  s3Region: string;
  localStorageDir: string;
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
    applicationsPort: Number(process.env.APPLICATIONS_PORT || 4001),
    storageDriver: process.env.STORAGE_DRIVER === 's3' ? 's3' : 'local',
    s3Endpoint: process.env.S3_ENDPOINT || 'http://localhost:9000',
    s3Bucket: process.env.S3_BUCKET || 'parikshahub',
    s3AccessKey: process.env.S3_ACCESS_KEY || 'minioadmin',
    s3SecretKey: process.env.S3_SECRET_KEY || 'minioadmin',
    s3Region: process.env.S3_REGION || 'us-east-1',
    localStorageDir: process.env.LOCAL_STORAGE_DIR || '.local-storage',
  };
}

export function schemaDbUrl(baseUrl: string, schema: string): string {
  const url = new URL(baseUrl);
  url.searchParams.set('schema', schema);
  return url.toString();
}
