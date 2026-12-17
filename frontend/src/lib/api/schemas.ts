import { z } from 'zod';

/** Email is trimmed and lower-cased before validation, matching the backend normalisation. */
export const emailSchema = z
  .string({ error: 'Enter your email address.' })
  .trim()
  .toLowerCase()
  .min(1, 'Enter your email address.')
  .max(255, 'Email must be 255 characters or fewer.')
  .pipe(z.email({ error: 'Enter a valid email address.' }));

/** Mirrors backend RegisterDto: 10-128 characters with at least one letter and one digit. */
export const passwordSchema = z
  .string({ error: 'Enter a password.' })
  .min(10, 'Password must be at least 10 characters.')
  .max(128, 'Password must be 128 characters or fewer.')
  .regex(/[A-Za-z]/, 'Password must contain at least one letter.')
  .regex(/\d/, 'Password must contain at least one digit.');

export const loginSchema = z.object({
  email: emailSchema,
  password: z
    .string({ error: 'Enter your password.' })
    .min(1, 'Enter your password.')
    .max(128, 'Password must be 128 characters or fewer.'),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const registerSchema = z.object({
  displayName: z
    .string({ error: 'Enter a display name.' })
    .trim()
    .min(2, 'Display name must be at least 2 characters.')
    .max(80, 'Display name must be 80 characters or fewer.'),
  email: emailSchema,
  password: passwordSchema,
});
export type RegisterInput = z.infer<typeof registerSchema>;

/** Refresh-token cookie value. Length bounds match the backend RefreshTokenDto. */
export const refreshTokenSchema = z.string().min(20).max(200);

/** Shape the backend returns from /auth/login, /auth/register and /auth/refresh. Validated by the BFF. */
export const authSessionSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(20),
  accessTokenExpiresIn: z.number().int().positive(),
  user: z.object({
    id: z.string(),
    email: z.string(),
    displayName: z.string(),
    role: z.enum(['USER', 'ADMIN']),
    emailVerified: z.boolean(),
    createdAt: z.string(),
  }),
});

export const paginationSchema = z.object({
  page: z.number().int().min(1).default(1),
  limit: z.number().int().min(1).max(100).default(20),
});
export type PaginationInput = z.input<typeof paginationSchema>;

/** Parses a value from the URL query string into a valid page number (defaults to 1). */
export function parsePageParam(raw: string | null | undefined): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

export function parseLimitParam(raw: string | null | undefined, fallback = 20): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 100 ? n : fallback;
}

/** Field-name -> message map for a failed Zod parse, first issue per field. */
export function zodFieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? String(issue.path[0]) : '_form';
    if (!(key in out)) out[key] = issue.message;
  }
  return out;
}

/** Session as seen by the browser: access token and user only (refresh token stays in the httpOnly cookie). */
export const browserSessionSchema = z.object({
  accessToken: z.string().min(1),
  accessTokenExpiresIn: z.number().int().positive(),
  user: authSessionSchema.shape.user,
});
