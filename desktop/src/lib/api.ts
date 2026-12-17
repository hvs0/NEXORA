import { native, type AuthKind, type ApiResponse } from './native';

/** Error carrying the backend's human-readable message. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Pulls a readable message from a NestJS error body (string or validation array). */
export function messageFromBody(status: number, body: unknown): string {
  if (body && typeof body === 'object' && 'message' in body) {
    const m = (body as { message: unknown }).message;
    if (typeof m === 'string') return m;
    if (Array.isArray(m)) return m.filter((x): x is string => typeof x === 'string').join('; ');
  }
  return `Request failed (${status})`;
}

export function unwrap<T>(res: ApiResponse): T {
  if (res.status >= 200 && res.status < 300) return res.body as T;
  throw new ApiError(messageFromBody(res.status, res.body), res.status);
}

export async function apiRequest<T>(
  method: string,
  path: string,
  opts: { auth?: AuthKind; token?: string | null; body?: unknown } = {},
): Promise<T> {
  const res = await native.apiCall(method, path, opts.auth ?? 'none', opts.token ?? null, opts.body);
  return unwrap<T>(res);
}
