'use client';

import Link from 'next/link';
import { PageHeader } from '@/components/site/page-header';
import { LocalTransferNotice } from '@/components/site/local-transfer-notice';
import { TransferErrorState } from '@/components/site/transfer-access-notice';
import { TransferStatusBadge, ProgressBar } from '@/components/site/transfer-status';
import { EmptyState } from '@/components/site/empty-state';
import { QueryError } from '@/components/site/query-error';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useClients, useTransfers } from '@/lib/api/hooks';
import { formatBytes, formatRelative, transferPercent } from '@/lib/format';
import { useSession } from '@/lib/session/use-session';

export default function DashboardPage() {
  const session = useSession();
  const clients = useClients();
  const transfers = useTransfers(1, 5);

  const activeClients = (clients.data ?? []).filter((client) => client.revokedAt === null);
  const lastSeen = activeClients
    .map((client) => client.lastSeenAt)
    .filter((value): value is string => value !== null)
    .sort((a, b) => (a < b ? 1 : -1))[0];

  return (
    <div className="flex flex-col gap-10">
      <PageHeader
        eyebrow="Overview"
        title={`Good to see you${session.user ? `, ${session.user.displayName}` : ''}.`}
        description="Live state from the NEXORA cloud API. Numbers here are read from the API, not estimated."
      />

      <LocalTransferNotice />

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Connected clients</CardTitle>
            <CardDescription>Phones and computers paired to this account.</CardDescription>
          </CardHeader>
          <CardContent>
            {clients.isPending ? (
              <Skeleton className="h-16 w-full" />
            ) : clients.isError ? (
              <QueryError error={clients.error} onRetry={() => void clients.refetch()} title="Could not load paired clients" />
            ) : (
              <div className="flex flex-col gap-4">
                <p className="font-serif text-5xl text-[#211914]" aria-label={`${activeClients.length} active clients`}>
                  {activeClients.length}
                </p>
                <p className="text-sm text-[#34271F]/80">
                  Last seen:{' '}
                  <span className="font-medium text-[#211914]">{lastSeen ? formatRelative(lastSeen) : 'No client has connected yet'}</span>
                </p>
                <Link href="/devices" className="text-sm text-[#987552] underline-offset-4 hover:underline">
                  Manage devices
                </Link>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Account</CardTitle>
            <CardDescription>Signed-in profile and security settings.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 text-sm text-[#34271F]/85">
            <p>
              <span className="text-[#34271F]/65">Email</span>
              <br />
              <span className="text-[#211914]">{session.user?.email ?? '—'}</span>
            </p>
            <Link href="/settings" className="text-[#987552] underline-offset-4 hover:underline">
              Account and security
            </Link>
          </CardContent>
        </Card>
      </div>

      <section aria-labelledby="recent-transfers" className="flex flex-col gap-4">
        <div className="flex items-end justify-between">
          <h2 id="recent-transfers" className="font-serif text-2xl text-[#211914]">
            Recent transfers
          </h2>
          <Link href="/transfers" className="text-sm text-[#987552] underline-offset-4 hover:underline">
            View all
          </Link>
        </div>
        {transfers.isPending ? (
          <Skeleton className="h-32 w-full" />
        ) : transfers.isError ? (
          <TransferErrorState error={transfers.error} onRetry={() => void transfers.refetch()} />
        ) : transfers.data.items.length === 0 ? (
          <EmptyState title="No transfers yet">Transfers are started from the desktop or Android app and appear here once recorded.</EmptyState>
        ) : (
          <ul className="flex flex-col gap-3">
            {transfers.data.items.map((transfer) => (
              <li key={transfer.id}>
                <Link href={`/transfers/${transfer.id}`} className="block rounded-2xl border border-[#D8C2A4]/70 bg-[#FFFEFC] p-5 hover:border-[#B5A18C]">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-sm text-[#211914]">
                      {transfer.files.length} file{transfer.files.length === 1 ? '' : 's'} · {formatBytes(transfer.totalBytes)}
                    </span>
                    <TransferStatusBadge state={transfer.status} />
                  </div>
                  <div className="mt-3">
                    <ProgressBar
                      percent={transferPercent(transfer.transferredBytes, transfer.totalBytes)}
                      label={`Transfer ${transfer.id} progress`}
                    />
                  </div>
                  <p className="mt-2 text-xs text-[#34271F]/70">Updated {formatRelative(transfer.updatedAt)}</p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
