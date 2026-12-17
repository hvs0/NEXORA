import { type NextRequest } from 'next/server';
import { refreshTokenSchema } from '@/lib/api/schemas';
import { REFRESH_COOKIE_NAME, apiUnreachable, callUpstream, clearRefreshCookie, errorJson, isSameOriginRequest, noStoreJson, sessionResponse } from '@/lib/session/bff';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return errorJson(403, 'Cross-origin request rejected.');
  const cookieValue = request.cookies.get(REFRESH_COOKIE_NAME)?.value;
  const parsed = refreshTokenSchema.safeParse(cookieValue);
  if (!parsed.success) {
    return clearRefreshCookie(noStoreJson({ statusCode: 401, message: 'No active session.', error: 'Unauthorized' }, 401));
  }

  const upstream = await callUpstream('/auth/refresh', { method: 'POST', body: { refreshToken: parsed.data } });
  if (!upstream) return apiUnreachable();
  if (!upstream.ok) {
    // Refresh token is invalid, expired or was reused: drop the cookie so the browser stops retrying.
    return clearRefreshCookie(noStoreJson({ statusCode: 401, message: 'Session has ended. Sign in again.', error: 'Unauthorized' }, 401));
  }
  return sessionResponse(upstream, 200);
}
