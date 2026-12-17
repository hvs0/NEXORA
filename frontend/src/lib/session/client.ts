import { apiRequest, type RequestOptions } from '@/lib/api/client';
import { ApiError, friendlyMessage } from '@/lib/api/errors';
import type { BrowserSession } from '@/lib/api/types';
import { browserSessionSchema } from '@/lib/api/schemas';
import { getAccessToken, setAnonymous, setAuthenticated } from './store';

/** Same-origin BFF routes. They hold the httpOnly refresh cookie; this code never sees the refresh token. */
const SESSION_ROUTE = '/api/session';

let refreshInFlight: Promise<boolean> | null = null;

/**
 * Exchanges the httpOnly refresh cookie for a new access token.
 * Concurrent callers share one request, which matters because refresh tokens are single-use.
 */
export function refreshSession(): Promise<boolean> {
  refreshInFlight ??= (async () => {
    try {
      const raw = await apiRequest<unknown>(`${SESSION_ROUTE}/refresh`, { method: 'POST', baseUrl: '' });
      const parsed = browserSessionSchema.safeParse(raw);
      if (!parsed.success) {
        setAnonymous();
        return false;
      }
      setAuthenticated(parsed.data as BrowserSession);
      return true;
    } catch {
      setAnonymous();
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

/** Called once on app start. Resolves to whether a valid session was restored. */
export function bootstrapSession(): Promise<boolean> {
  return refreshSession();
}

export async function signInWith(
  endpoint: 'login' | 'register',
  body: Record<string, unknown>,
): Promise<void> {
  const raw = await apiRequest<unknown>(`${SESSION_ROUTE}/${endpoint}`, { method: 'POST', body, baseUrl: '' });
  const parsed = browserSessionSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ApiError('unknown', null, friendlyMessage('unknown'));
  }
  setAuthenticated(parsed.data as BrowserSession);
}

export async function signOut(): Promise<void> {
  try {
    await apiRequest<void>(`${SESSION_ROUTE}/logout`, { method: 'POST', baseUrl: '' });
  } finally {
    setAnonymous();
  }
}

/**
 * Calls the REST API with the in-memory access token. On a 401 it refreshes once and retries.
 * If the refresh fails, the session becomes anonymous and the original error is thrown.
 */
export async function authorizedRequest<T>(path: string, options: Omit<RequestOptions, 'accessToken'> = {}): Promise<T> {
  if (!getAccessToken()) {
    const restored = await refreshSession();
    if (!restored) throw new ApiError('unauthorized', 401, friendlyMessage('unauthorized'));
  }
  try {
    return await apiRequest<T>(path, { ...options, accessToken: getAccessToken() });
  } catch (error) {
    if (error instanceof ApiError && error.kind === 'unauthorized') {
      const restored = await refreshSession();
      if (!restored) throw error;
      return apiRequest<T>(path, { ...options, accessToken: getAccessToken() });
    }
    throw error;
  }
}
