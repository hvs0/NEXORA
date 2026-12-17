import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  APP_PUBLIC_URL: z.url().default('http://localhost:3000'),
  RESEND_API_KEY: z.string().default(''),
  MAIL_FROM: z.string().default('NEXORA <onboarding@resend.dev>'),
  PAIRING_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(300),
  TRANSFER_STORAGE_DIR: z.string().default('.data/transfers'),
  TRANSFER_MAX_FILE_BYTES: z.coerce.number().int().positive().default(4 * 1024 ** 3),
  TRANSFER_MAX_FILES: z.coerce.number().int().positive().max(500).default(100),
  TRANSFER_STALE_SECONDS: z.coerce.number().int().positive().default(300),
  // Set to "false" only in automated tests that run many flows from one IP.
  RATE_LIMIT_ENABLED: z.enum(['true', 'false']).default('true'),
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.JWT_ACCESS_SECRET.includes('change-me')) {
    throw new Error('JWT_ACCESS_SECRET must be replaced in production');
  }
  return parsed.data;
}

export function corsOrigins(raw: string): string[] {
  return raw.split(',').map((origin) => origin.trim()).filter(Boolean);
}
