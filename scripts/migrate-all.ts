import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { Pool } from 'pg';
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

async function main() {
  const pool = new Pool({ connectionString: baseUrl });
  try {
    for (const svc of services) {
      const schemaName = svc.replace(/-/g, '_');
      await pool.query(`CREATE SCHEMA IF NOT EXISTS "${schemaName}";`);
    }
  } finally {
    await pool.end();
  }

  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const svc of services) {
    const key = `${svc.replace(/-/g, '_').toUpperCase()}_DATABASE_URL`;
    if (!env[key]) {
      env[key] = withSchema(baseUrl, svc.replace(/-/g, '_'));
    }
  }

  const mode = process.argv.includes('--dev') ? 'dev' : 'deploy';
  const nameIdx = process.argv.indexOf('--name');
  const customName = nameIdx >= 0 ? process.argv[nameIdx + 1] : undefined;
  for (const svc of services) {
    console.log(`Running Prisma migrate (${mode}) for ${svc}...`);
    const migName = customName || `update_${svc}`;
    const cmd = mode === 'dev'
      ? `npx prisma migrate dev --name ${migName} --schema services/${svc}/prisma/schema.prisma`
      : `npx prisma migrate deploy --schema services/${svc}/prisma/schema.prisma`;
    execSync(cmd, { stdio: 'inherit', env });
  }
  console.log('Migrations complete for:', services.join(', '));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
