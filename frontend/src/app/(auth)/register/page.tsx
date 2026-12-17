import { AuthLayout } from '@/components/site/auth-layout';
import Link from 'next/link';
import { RegisterForm } from './register-form';

export const metadata = { title: 'Create account' };

export default function RegisterPage() {
  return (
    <AuthLayout
      title="Create your account"
      description="Your account is the cloud home for your paired devices and transfer history. Verification email is sent when the API has mail configured."
      footer={
        <Link href="/" className="underline-offset-4 hover:underline">
          What NEXORA does
        </Link>
      }
    >
      <RegisterForm />
    </AuthLayout>
  );
}
