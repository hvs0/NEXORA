/*
 * Runs a Prisma (or other) command against the NEXORA LOCAL development database only.
 *
 * Why this exists: a Windows user-level DATABASE_URL can override backend/.env, and Prisma will
 * then migrate whatever database it points at. This wrapper ignores the process environment for
 * DATABASE_URL, reads it from backend/.env, and refuses any host other than localhost / 127.0.0.1.
 * It never prints the connection string.
 *
 * Usage: node scripts/db-run.cjs <command> [args...]
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const envFile = path.resolve(__dirname, '..', '.env');

function readEnvValue(file, key) {
  if (!fs.existsSync(file)) return undefined;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m && m[1] === key) return m[2].replace(/^["']|["']$/g, '');
  }
  return undefined;
}

const url = readEnvValue(envFile, 'DATABASE_URL');
if (!url) {
  console.error('db-run: DATABASE_URL is not set in backend/.env. Refusing to run.');
  process.exit(2);
}
let host;
try {
  host = new URL(url).hostname;
} catch {
  console.error('db-run: DATABASE_URL in backend/.env is not a valid URL. Refusing to run.');
  process.exit(2);
}
if (!LOCAL_HOSTS.has(host)) {
  console.error(`db-run: backend/.env points at a non-local host. Refusing to run. (host is not localhost)`);
  process.exit(2);
}
const [cmd, ...args] = process.argv.slice(2);
if (!cmd) {
  console.error('db-run: no command given.');
  process.exit(2);
}
const env = { ...process.env, DATABASE_URL: url };
const result = spawnSync(cmd, args, { stdio: 'inherit', env, shell: true, cwd: path.resolve(__dirname, '..') });
process.exit(result.status ?? 1);
