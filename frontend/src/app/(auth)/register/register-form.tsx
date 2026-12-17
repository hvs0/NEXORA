'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError, friendlyMessage } from '@/lib/api/errors';
import { registerSchema, zodFieldErrors } from '@/lib/api/schemas';
import { signInWith } from '@/lib/session/client';

type Errors = Partial<Record<'displayName' | 'email' | 'password' | 'form', string>>;

export function RegisterForm() {
  const router = useRouter();
  const [errors, setErrors] = useState<Errors>({});
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const parsed = registerSchema.safeParse({
      displayName: form.get('displayName'),
      email: form.get('email'),
      password: form.get('password'),
    });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error) as Errors);
      return;
    }
    setErrors({});
    setPending(true);
    try {
      await signInWith('register', parsed.data);
      router.replace('/dashboard');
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
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <Label htmlFor="displayName">Display name</Label>
        <Input id="displayName" name="displayName" autoComplete="name" aria-invalid={Boolean(errors.displayName)} />
        {errors.displayName ? <p className="text-sm text-[#211914]">{errors.displayName}</p> : null}
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="email">Email</Label>
        <Input id="email" name="email" type="email" autoComplete="email" aria-invalid={Boolean(errors.email)} />
        {errors.email ? <p className="text-sm text-[#211914]">{errors.email}</p> : null}
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="password">Password</Label>
        <Input id="password" name="password" type="password" autoComplete="new-password" aria-invalid={Boolean(errors.password)} aria-describedby="password-hint" />
        <p id="password-hint" className="text-xs text-[#34271F]/75">At least 10 characters, with one letter and one digit.</p>
        {errors.password ? <p className="text-sm text-[#211914]">{errors.password}</p> : null}
      </div>
      {errors.form ? (
        <p role="alert" className="rounded-xl bg-[#EFE7DC] px-4 py-3 text-sm text-[#211914]">
          {errors.form}
        </p>
      ) : null}
      <Button type="submit" size="lg" disabled={pending} className="w-full">
        {pending ? 'Creating account…' : 'Create account'}
      </Button>
      <p className="text-center text-sm text-[#34271F]/80">
        Already registered?{' '}
        <Link href="/login" className="text-[#987552] underline-offset-4 hover:underline">
          Sign in
        </Link>
      </p>
    </form>
  );
}
