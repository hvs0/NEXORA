'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/cn';
import { useSession } from '@/lib/session/use-session';
import { signOut } from '@/lib/session/client';
import { Wordmark } from './brand';
import { useState } from 'react';

const NAV = [
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/devices', label: 'Devices' },
  { href: '/transfers', label: 'Transfers' },
  { href: '/wearables', label: 'Wearables' },
  { href: '/notifications', label: 'Notifications' },
  { href: '/settings', label: 'Account' },
] as const;

export function AppShell({ children }: { children: ReactNode }) {
  const session = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    if (session.status === 'anonymous') {
      const next = pathname && pathname !== '/' ? `?next=${encodeURIComponent(pathname)}` : '';
      router.replace(`/login${next}`);
    }
  }, [session.status, pathname, router]);

  if (session.status !== 'authenticated') {
    return (
      <div className="mx-auto flex min-h-dvh max-w-6xl flex-col gap-6 px-6 py-16" aria-busy="true" aria-label="Checking your session">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await signOut();
    } finally {
      router.replace('/login');
    }
  }

  return (
    <div className="min-h-dvh">
      <header className="border-b border-[#D8C2A4]/60 bg-[#F7F3ED]/95">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-4">
          <Wordmark />
          <div className="flex items-center gap-4">
            <span className="hidden text-sm text-[#34271F]/80 sm:inline">{session.user?.displayName}</span>
            <Button variant="secondary" size="sm" onClick={handleSignOut} disabled={signingOut}>
              {signingOut ? 'Signing out…' : 'Sign out'}
            </Button>
          </div>
        </div>
        <nav aria-label="Main" className="mx-auto max-w-6xl overflow-x-auto px-6">
          <ul className="flex gap-1 pb-3">
            {NAV.map((item) => {
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'block whitespace-nowrap rounded-full px-4 py-1.5 text-sm transition-colors',
                      active ? 'bg-[#34271F] text-[#FFFEFC]' : 'text-[#34271F] hover:bg-[#EFE7DC]',
                    )}
                  >
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </header>
      <main id="main" className="mx-auto max-w-6xl px-6 py-10">
        {children}
      </main>
    </div>
  );
}
