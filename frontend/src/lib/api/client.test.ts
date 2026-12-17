import { describe, expect, it, vi } from 'vitest';
import { apiRequest } from './client';
import { ApiError } from './errors';

const BASE = 'http://api.test/api/v1';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('apiRequest error mapping', () => {
  it('returns parsed JSON on success and sends the bearer token', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(200, { id: 'u1' }));
    const result = await apiRequest<{ id: string }>('/auth/me', { accessToken: 'tok', baseUrl: BASE, fetchImpl });
    expect(result).toEqual({ id: 'u1' });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(`${BASE}/auth/me`);
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer tok');
  });

  it('returns undefined for 204 No Content', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
    await expect(apiRequest<void>('/auth/logout', { method: 'POST', baseUrl: BASE, fetchImpl })).resolves.toBeUndefined();
  });

  it('maps a 401 response to an unauthorized ApiError', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(401, { statusCode: 401, message: 'Client credential required' }));
    const error = await apiRequest('/transfers', { baseUrl: BASE, fetchImpl }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).kind).toBe('unauthorized');
    expect((error as ApiError).message).toBe('Client credential required');
  });

  it('maps a network failure (backend down) to a network ApiError, not a raw TypeError', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('fetch failed'));
    const error = await apiRequest('/clients', { baseUrl: BASE, fetchImpl }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).kind).toBe('network');
    expect((error as ApiError).status).toBeNull();
  });

  it('maps a non-JSON 500 response to a server ApiError with friendly copy', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response('<h1>boom</h1>', { status: 500 }));
    const error = await apiRequest('/devices', { baseUrl: BASE, fetchImpl }).catch((e: unknown) => e);
    expect((error as ApiError).kind).toBe('server');
    expect((error as ApiError).message).toMatch(/server returned an error/i);
  });

  it('rethrows AbortError so cancelled queries are not reported as failures', async () => {
    const abort = new DOMException('aborted', 'AbortError');
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(abort);
    await expect(apiRequest('/clients', { baseUrl: BASE, fetchImpl })).rejects.toBe(abort);
  });
});
