'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import Link from 'next/link';
import { PageHeader } from '@/components/site/page-header';
import { QueryError } from '@/components/site/query-error';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';
import { useCurrentUser } from '@/lib/api/hooks';
import { formatDateTime } from '@/lib/format';
import { signOut } from '@/lib/session/client';

export default function SettingsPage() {
  const router = useRouter();
  const me = useCurrentUser();
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await signOut();
    } finally {
      router.replace('/login');
    }
  }

  return (
    <div className="flex flex-col gap-10">
      <PageHeader eyebrow="Account" title="Account and security" description="Your profile as the API reports it, and how this browser keeps you signed in." />

      <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>Profile</CardTitle>
            <CardDescription>Read from GET /auth/me.</CardDescription>
          </CardHeader>
          <CardContent>
            {me.isPending ? (
              <Skeleton className="h-40 w-full" />
            ) : me.isError ? (
              <QueryError error={me.error} onRetry={() => void me.refetch()} title="Could not load your profile" />
            ) : (
              <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-4 text-sm">
                <dt className="text-[#34271F]/70">Name</dt>
                <dd className="text-[#211914]">{me.data.displayName}</dd>
                <dt className="text-[#34271F]/70">Email</dt>
                <dd className="break-all text-[#211914]">{me.data.email}</dd>
                <dt className="text-[#34271F]/70">Role</dt>
                <dd><Badge tone="outline">{me.data.role === 'ADMIN' ? 'Administrator' : 'Member'}</Badge></dd>
                <dt className="text-[#34271F]/70">Email verified</dt>
                <dd className="text-[#211914]">{me.data.emailVerified ? 'Yes' : 'Not yet. Check your inbox for the link.'}</dd>
                <dt className="text-[#34271F]/70">Member since</dt>
                <dd className="text-[#211914]">{formatDateTime(me.data.createdAt)}</dd>
              </dl>
            )}
          </CardContent>
        </Card>

        <div className="flex flex-col gap-6">
          <Card>
            <CardHeader>
              <CardTitle>How this browser keeps you signed in</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 text-sm leading-relaxed text-[#34271F]/85">
              <p>The short-lived access token is held in memory only. It is not written to local storage, so closing the tab removes it.</p>
              <p>The long-lived refresh token is kept in an httpOnly cookie that page scripts cannot read. It is sent only to NEXORA&apos;s session routes.</p>
              <p>Refresh tokens rotate on every use. If a reused token is detected, the API ends that session family.</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Sign out</CardTitle>
              <CardDescription>Revokes this session&apos;s refresh token on the server and clears the cookie in this browser.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div>
                <Button variant="secondary" onClick={() => void handleSignOut()} disabled={signingOut}>
                  {signingOut ? 'Signing out…' : 'Sign out of NEXORA'}
                </Button>
              </div>
              <p className="text-sm text-[#34271F]/80">
                To remove a paired phone or computer, use <Link href="/devices" className="text-[#987552] underline-offset-4 hover:underline">Devices</Link>.
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
