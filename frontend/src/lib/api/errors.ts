export type ApiErrorKind =
  | 'network'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'validation'
  | 'conflict'
  | 'rate_limited'
  | 'server'
  | 'unknown';

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number | null;
  /** Field name -> first message for that field (validation errors only). */
  readonly fieldErrors: Readonly<Record<string, string>>;

  constructor(
    kind: ApiErrorKind,
    status: number | null,
    message: string,
    fieldErrors: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = status;
    this.fieldErrors = fieldErrors;
  }
}

export function kindForStatus(status: number): ApiErrorKind {
  if (status === 400 || status === 422) return 'validation';
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'server';
  return 'unknown';
}

const FRIENDLY_MESSAGES: Record<ApiErrorKind, string> = {
  network: 'Cannot reach the NEXORA API. Check that the backend is running and NEXT_PUBLIC_API_URL is correct.',
  unauthorized: 'Your session has expired. Please sign in again.',
  forbidden: 'You do not have permission to do that.',
  not_found: 'That item could not be found.',
  validation: 'Some of the information is invalid.',
  conflict: 'That conflicts with existing data.',
  rate_limited: 'Too many requests. Wait a moment and try again.',
  server: 'The server returned an error. Try again shortly.',
  unknown: 'Something went wrong. Try again.',
};

export function friendlyMessage(kind: ApiErrorKind): string {
  return FRIENDLY_MESSAGES[kind];
}

/** Extracts the first message per field from class-validator style messages, e.g. "email must be an email". */
export function parseFieldErrors(messages: string[]): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const message of messages) {
    const match = /^([a-z][a-zA-Z0-9]*) /.exec(message);
    if (match?.[1] && !(match[1] in fields)) {
      fields[match[1]] = message;
    }
  }
  return fields;
}

/** Maps a non-2xx response (status + parsed JSON body, if any) to an ApiError. */
export function apiErrorFromResponse(status: number, body: unknown): ApiError {
  const kind = kindForStatus(status);
  let serverMessage: string | null = null;
  let fieldErrors: Record<string, string> = {};

  if (body && typeof body === 'object' && 'fieldErrors' in body) {
    const raw = (body as { fieldErrors: unknown }).fieldErrors;
    if (raw && typeof raw === 'object') {
      fieldErrors = Object.fromEntries(
        Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
      );
    }
  }

  if (body && typeof body === 'object' && 'message' in body) {
    const raw = (body as { message: unknown }).message;
    if (typeof raw === 'string' && raw.trim().length > 0) {
      serverMessage = raw;
    } else if (Array.isArray(raw) && raw.every((m) => typeof m === 'string')) {
      fieldErrors = { ...parseFieldErrors(raw), ...fieldErrors };
      serverMessage = raw.join('; ');
    }
  }

  // 4xx keeps the server's wording when it has one (e.g. "Invalid email or password").
  // 5xx and unparseable bodies fall back to the stable friendly copy.
  const isClientError = status >= 400 && status < 500;
  const message = isClientError && serverMessage ? serverMessage : friendlyMessage(kind);

  return new ApiError(kind, status, message, fieldErrors);
}

export function networkError(): ApiError {
  return new ApiError('network', null, friendlyMessage('network'));
}

/** Normalises anything thrown by the client into an ApiError. */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof Error && error.name === 'AbortError') throw error;
  return new ApiError('unknown', null, friendlyMessage('unknown'));
}
