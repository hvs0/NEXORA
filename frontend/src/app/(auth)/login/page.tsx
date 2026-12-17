import { Suspense } from 'react';
import { AuthLayout } from '@/components/site/auth-layout';
import Link from 'next/link';
import { LoginForm } from './login-form';

export const metadata = { title: 'Sign in' };

export default function LoginPage() {
  return (
    <AuthLayout
      title="Sign in"
      description="Access your cloud-connected NEXORA account. Your session stays in this browser tab and renews itself securely."
      footer={
        <Link href="/" className="underline-offset-4 hover:underline">
          What NEXORA does
        </Link>
      }
    >
      <Suspense fallback={<p className="text-sm text-[#34271F]/80">Loading…</p>}>
        <LoginForm />
      </Suspense>
    </AuthLayout>
  );
}
