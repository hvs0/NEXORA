import Link from 'next/link';
import { type ReactNode } from 'react';
import { Wordmark } from './brand';

export function AuthLayout({ title, description, children, footer }: { title: string; description: string; children: ReactNode; footer: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-6">
        <Wordmark />
        <Link href="/" className="text-sm text-[#34271F] underline-offset-4 hover:underline">
          Back to overview
        </Link>
      </header>
      <main id="main" className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-6 pb-16">
        <h1 className="font-serif text-3xl text-[#211914]">{title}</h1>
        <p className="mt-3 text-[15px] leading-relaxed text-[#34271F]/80">{description}</p>
        <div className="mt-8 rounded-2xl border border-[#D8C2A4]/70 bg-[#FFFEFC] p-7 shadow-[0_8px_24px_-12px_rgba(52,39,31,0.12)]">
          {children}
        </div>
        <div className="mt-6 text-center text-sm text-[#34271F]/80">{footer}</div>
      </main>
    </div>
  );
}
