/* Creates the dedicated test database (if missing) and applies migrations. Never touches the dev database. */
const { execSync } = require('child_process');
const path = require('path');
const { PrismaClient } = require('@prisma/client');

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL || 'postgresql://nexora:nexora@127.0.0.1:5432/nexora_test?schema=public';

(async () => {
  const url = new URL(TEST_DB_URL);
  const dbName = url.pathname.replace('/', '');
  if (!/^nexora_test/.test(dbName)) {
    throw new Error(`Refusing to run e2e tests against non-test database "${dbName}"`);
  }
  const admin = new URL(TEST_DB_URL);
  admin.pathname = '/postgres';
  const prisma = new PrismaClient({ datasources: { db: { url: admin.toString() } } });
  try {
    const exists = await prisma.$queryRawUnsafe(`SELECT 1 FROM pg_database WHERE datname = '${dbName}'`);
    if (exists.length === 0) {
      await prisma.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);
    }
  } finally {
    await prisma.$disconnect();
  }
  execSync('npx prisma migrate deploy', {
    cwd: path.resolve(__dirname, '../..'),
    env: { ...process.env, DATABASE_URL: TEST_DB_URL },
    stdio: 'inherit',
  });
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
