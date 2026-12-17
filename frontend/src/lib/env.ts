/**
 * Public API base URL (includes /api/v1). Inlined at build time by Next.js.
 * It is a public address, not a secret, so it is safe in client code.
 */
const DEFAULT_API_URL = 'http://localhost:4000/api/v1';

export function getApiBaseUrl(): string {
  const raw = process.env.NEXT_PUBLIC_API_URL?.trim();
  const base = raw && raw.length > 0 ? raw : DEFAULT_API_URL;
  return base.replace(/\/+$/, '');
}

export const API_BASE_URL = getApiBaseUrl();
