import { type NextRequest } from 'next/server';
import { loginSchema } from '@/lib/api/schemas';
import { apiUnreachable, callUpstream, errorJson, isSameOriginRequest, readJsonBody, relayUpstreamError, sessionResponse, validationJson } from '@/lib/session/bff';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return errorJson(403, 'Cross-origin request rejected.');
  const parsed = loginSchema.safeParse(await readJsonBody(request));
  if (!parsed.success) return validationJson(parsed.error);

  const upstream = await callUpstream('/auth/login', { method: 'POST', body: parsed.data });
  if (!upstream) return apiUnreachable();
  if (!upstream.ok) return relayUpstreamError(upstream);
  return sessionResponse(upstream, 200);
}
