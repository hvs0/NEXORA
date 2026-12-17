import { API_BASE_URL } from '@/lib/env';
import { apiErrorFromResponse, networkError } from './errors';

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  /** Bearer access token, held in memory by the session layer. */
  accessToken?: string | null;
  signal?: AbortSignal;
  /** Override for tests. Defaults to the global fetch. */
  fetchImpl?: typeof fetch;
  baseUrl?: string;
}

/**
 * Calls the REST API and returns parsed JSON (or undefined for 204).
 * Throws ApiError for every failure, including network failures, so callers handle one type.
 */
export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, accessToken, signal, fetchImpl = fetch, baseUrl = API_BASE_URL } = options;
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
      cache: 'no-store',
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error;
    throw networkError();
  }

  if (response.status === 204) return undefined as T;

  const parsed: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    throw apiErrorFromResponse(response.status, parsed);
  }
  return parsed as T;
}
