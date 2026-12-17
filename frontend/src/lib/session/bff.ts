import { NextResponse, type NextRequest } from 'next/server';
import type { z } from 'zod';
import { API_BASE_URL } from '@/lib/env';
import { authSessionSchema, zodFieldErrors } from '@/lib/api/schemas';
import type { BrowserSession } from '@/lib/api/types';

/**
 * Server-only helpers for the same-origin session routes (/api/session/*).
 *
 * Why this design: the NEXORA API returns the refresh token in the JSON body. Browser JavaScript
 * could store it, but any XSS would then steal a long-lived credential. Here the refresh token is
 * moved into an httpOnly cookie that JavaScript cannot read, scoped to /api/session so it is only
 * sent to these routes. The access token (15 min) is returned to the page and held in memory only.
 */
export const REFRESH_COOKIE_NAME = 'nexora_rt';
export const REFRESH_COOKIE_PATH = '/api/session';
const REFRESH_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export function refreshCookieOptions(maxAge: number = REFRESH_MAX_AGE_SECONDS) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: REFRESH_COOKIE_PATH,
    maxAge,
  };
}

/**
 * Defence in depth on top of SameSite=Lax: a browser POST from another site is rejected.
 * Requests without an Origin header (non-browser callers) are allowed; they still need the cookie.
 */
export function isSameOriginRequest(request: NextRequest): boolean {
  const origin = request.headers.get('origin');
  if (origin === null) return true;
  return origin === new URL(request.url).origin;
}

export function noStoreJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

export function errorJson(status: number, message: string, fieldErrors?: Record<string, string>): NextResponse {
  return noStoreJson({ statusCode: status, message, error: status === 400 ? 'Bad Request' : 'Error', fieldErrors }, status);
}

export function validationJson(error: z.ZodError): NextResponse {
  return errorJson(400, 'Some of the information is invalid.', zodFieldErrors(error));
}

export async function readJsonBody(request: NextRequest): Promise<unknown> {
  try {
    return (await request.json()) as unknown;
  } catch {
    return undefined;
  }
}

/** Calls the upstream API from the server. Returns null if the API is unreachable. */
export async function callUpstream(path: string, init: { method: 'POST'; body?: unknown }): Promise<Response | null> {
  try {
    return await fetch(`${API_BASE_URL}${path}`, {
      method: init.method,
      headers: {
        Accept: 'application/json',
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: 'no-store',
    });
  } catch {
    return null;
  }
}

export function apiUnreachable(): NextResponse {
  return errorJson(502, 'Cannot reach the NEXORA API. Check that the backend is running.');
}

/** Relays an upstream error body unchanged (status and message come from the API). */
export async function relayUpstreamError(upstream: Response): Promise<NextResponse> {
  const body: unknown = await upstream.json().catch(() => undefined);
  const fallback = { statusCode: upstream.status, message: 'Request failed', error: 'Error' };
  return noStoreJson(body && typeof body === 'object' ? body : fallback, upstream.status);
}

/**
 * Turns a successful upstream session into the browser payload and sets the refresh cookie.
 * Returns a 502 if the upstream response does not match the expected shape.
 */
export async function sessionResponse(upstream: Response, status: number): Promise<NextResponse> {
  const raw: unknown = await upstream.json().catch(() => undefined);
  const parsed = authSessionSchema.safeParse(raw);
  if (!parsed.success) {
    return errorJson(502, 'Unexpected response from the NEXORA API.');
  }
  const { accessToken, refreshToken, accessTokenExpiresIn, user } = parsed.data;
  const browserSession: BrowserSession = { accessToken, accessTokenExpiresIn, user };
  const response = noStoreJson(browserSession, status);
  response.cookies.set(REFRESH_COOKIE_NAME, refreshToken, refreshCookieOptions());
  return response;
}

export function clearRefreshCookie(response: NextResponse): NextResponse {
  response.cookies.set(REFRESH_COOKIE_NAME, '', { ...refreshCookieOptions(0) });
  return response;
}
