import { type NextRequest } from 'next/server';
import { refreshTokenSchema } from '@/lib/api/schemas';
import { REFRESH_COOKIE_NAME, callUpstream, clearRefreshCookie, errorJson, isSameOriginRequest, noStoreJson } from '@/lib/session/bff';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return errorJson(403, 'Cross-origin request rejected.');
  const parsed = refreshTokenSchema.safeParse(request.cookies.get(REFRESH_COOKIE_NAME)?.value);
  if (parsed.success) {
    // Revoke server-side. Failure here must not block the local sign-out, so the result is ignored.
    await callUpstream('/auth/logout', { method: 'POST', body: { refreshToken: parsed.data } });
  }
  const response = noStoreJson({ ok: true }, 200);
  return clearRefreshCookie(response);
}
