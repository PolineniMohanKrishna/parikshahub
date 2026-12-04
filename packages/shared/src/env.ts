import dotenv from 'dotenv';
dotenv.config();

export interface ServiceConfig {
  databaseUrl: string;
  jwtSecret: string;
  applicationsPort: number;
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
  };
}

export function schemaDbUrl(baseUrl: string, schema: string): string {
  const url = new URL(baseUrl);
  url.searchParams.set('schema', schema);
  return url.toString();
}
