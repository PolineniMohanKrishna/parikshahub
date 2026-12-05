import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
dotenv.config();

const servicesRoot = path.resolve(process.cwd(), 'services');
const services = fs
  .readdirSync(servicesRoot, { withFileTypes: true })
  .filter((d) => d.isDirectory() && fs.existsSync(path.join(servicesRoot, d.name, 'prisma', 'schema.prisma')))
  .map((d) => d.name);

const baseUrl = process.env.DATABASE_URL || 'postgresql://postgres@localhost:5432/parikshahub';

function withSchema(url: string, schema: string): string {
  const u = new URL(url);
  u.searchParams.set('schema', schema);
  return u.toString();
}

const env: NodeJS.ProcessEnv = {
  ...process.env,
  APPLICATIONS_DATABASE_URL: process.env.APPLICATIONS_DATABASE_URL || withSchema(baseUrl, 'applications'),
  ALLOCATION_DATABASE_URL: process.env.ALLOCATION_DATABASE_URL || withSchema(baseUrl, 'allocation'),
};

for (const svc of services) {
  console.log(`Generating Prisma client for ${svc}...`);
  execSync(`npx prisma generate --schema services/${svc}/prisma/schema.prisma`, {
    stdio: 'inherit',
    env,
  });
}
console.log('Prisma clients generated for:', services.join(', '));
