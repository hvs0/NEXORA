'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError, friendlyMessage } from '@/lib/api/errors';
import { loginSchema, zodFieldErrors } from '@/lib/api/schemas';
import { signInWith } from '@/lib/session/client';

type Errors = Partial<Record<'email' | 'password' | 'form', string>>;

/** Only same-site relative paths are allowed after login, which prevents open redirects. */
export function safeNextPath(raw: string | null): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return '/dashboard';
  return raw;
}

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [errors, setErrors] = useState<Errors>({});
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const parsed = loginSchema.safeParse({ email: form.get('email'), password: form.get('password') });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error) as Errors);
      return;
    }
    setErrors({});
    setPending(true);
    try {
      await signInWith('login', parsed.data);
      router.replace(safeNextPath(searchParams.get('next')));
    } catch (error) {
      const apiError = error instanceof ApiError ? error : null;
      setErrors({
        ...(apiError?.fieldErrors as Errors | undefined),
        form: apiError?.message ?? friendlyMessage('unknown'),
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5" aria-describedby={errors.form ? 'login-error' : undefined}>
      <div className="flex flex-col gap-2">
        <Label htmlFor="email">Email</Label>
        <Input id="email" name="email" type="email" autoComplete="email" aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? 'email-error' : undefined} />
        {errors.email ? <p id="email-error" className="text-sm text-[#211914]">{errors.email}</p> : null}
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="password">Password</Label>
        <Input id="password" name="password" type="password" autoComplete="current-password" aria-invalid={Boolean(errors.password)} aria-describedby={errors.password ? 'password-error' : undefined} />
        {errors.password ? <p id="password-error" className="text-sm text-[#211914]">{errors.password}</p> : null}
      </div>
      {errors.form ? (
        <p id="login-error" role="alert" className="rounded-xl bg-[#EFE7DC] px-4 py-3 text-sm text-[#211914]">
          {errors.form}
        </p>
      ) : null}
      <Button type="submit" size="lg" disabled={pending} className="w-full">
        {pending ? 'Signing in…' : 'Sign in'}
      </Button>
      <p className="text-center text-sm text-[#34271F]/80">
        New to NEXORA?{' '}
        <Link href="/register" className="text-[#987552] underline-offset-4 hover:underline">
          Create an account
        </Link>
      </p>
    </form>
  );
}
