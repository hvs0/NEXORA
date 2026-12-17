/* Fails if DATABASE_URL (process env) points at a non-local host. Used by the test DB preparer. */
const LOCAL = new Set(['localhost', '127.0.0.1', '::1']);
const url = process.env.TEST_DATABASE_URL || 'postgresql://nexora:nexora@127.0.0.1:5432/nexora_test?schema=public';
const u = new URL(url);
if (!LOCAL.has(u.hostname) || !/^nexora_test/.test(u.pathname.replace('/', ''))) {
  console.error('assert-local-db: test database must be a nexora_test* database on localhost. Refusing.');
  process.exit(2);
}
