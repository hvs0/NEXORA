'use client';

import { useState } from 'react';
import { PageHeader } from '@/components/site/page-header';
import { LocalTransferNotice } from '@/components/site/local-transfer-notice';
import { EmptyState } from '@/components/site/empty-state';
import { QueryError } from '@/components/site/query-error';
import { PairingQr } from '@/components/site/pairing-qr';
import { useNow } from '@/components/site/use-now';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { useClients, useCreatePairingToken, useRevokeClient } from '@/lib/api/hooks';
import type { PairedClient, PairingToken } from '@/lib/api/types';
import { formatDateTime, formatRelative } from '@/lib/format';

const platformLabel = (platform: PairedClient['platform']) => (platform === 'ANDROID' ? 'Android' : 'Windows');

export default function DevicesPage() {
  return (
    <div className="flex flex-col gap-10">
      <PageHeader
        eyebrow="Devices"
        title="Paired devices"
        description="Pair an Android phone or Windows computer with this account, and revoke access you no longer want."
      />
      <LocalTransferNotice />
      <div className="grid gap-6 lg:grid-cols-[1fr_1.1fr]">
        <PairingPanel />
        <ClientsPanel />
      </div>
    </div>
  );
}

function PairingPanel() {
  const create = useCreatePairingToken();
  const [token, setToken] = useState<PairingToken | null>(null);
  const now = useNow();

  const expiresAtMs = token ? new Date(token.expiresAt).getTime() : null;
  const remaining = expiresAtMs === null ? 0 : Math.max(0, Math.floor((expiresAtMs - now) / 1000));
  const expired = token !== null && remaining === 0;

  async function generate() {
    const created = await create.mutateAsync().catch(() => null);
    if (created) setToken(created);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Pair a new device</CardTitle>
        <CardDescription>
          Pairing is a one-time code. The desktop and Android apps read it from the QR code; this page never sees their
          credentials.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-[#34271F]/85">
          <li>Generate a code below while signed in here.</li>
          <li>In the NEXORA Android or Windows app, choose “Pair with QR code”.</li>
          <li>Scan the code before it expires. A used or expired code cannot be reused.</li>
        </ol>

        {token && !expired ? (
          <div className="flex flex-col items-start gap-3">
            <PairingQr payload={token.payload} />
            <p className="text-sm text-[#34271F]/85" aria-live="polite">
              Expires in{' '}
              <span className="font-medium tabular-nums text-[#211914]">
                {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}
              </span>{' '}
              (at {formatDateTime(token.expiresAt)})
            </p>
          </div>
        ) : null}

        {expired ? <p className="text-sm text-[#211914]">This code has expired. Generate a new one to pair.</p> : null}

        {create.isError ? (
          <QueryError error={create.error} title="Could not create a pairing code" />
        ) : null}

        <div>
          <Button onClick={() => void generate()} disabled={create.isPending}>
            {create.isPending ? 'Generating…' : token ? 'Generate a new code' : 'Generate pairing code'}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function ClientsPanel() {
  const clients = useClients();
  const revoke = useRevokeClient();
  const [confirmId, setConfirmId] = useState<string | null>(null);

  async function handleRevoke(id: string) {
    try {
      await revoke.mutateAsync(id);
      setConfirmId(null);
    } catch {
      // Error is shown from revoke.error below.
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Paired clients</CardTitle>
        <CardDescription>Revoking a client disables its credential and cancels any transfer it is part of.</CardDescription>
      </CardHeader>
      <CardContent>
        {clients.isPending ? (
          <div className="flex flex-col gap-3">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : clients.isError ? (
          <QueryError error={clients.error} onRetry={() => void clients.refetch()} title="Could not load paired clients" />
        ) : clients.data.length === 0 ? (
          <EmptyState title="No devices paired yet">Generate a pairing code and scan it from the Android or Windows app.</EmptyState>
        ) : (
          <ul className="divide-y divide-[#D8C2A4]/70">
            {clients.data.map((client) => {
              const revoked = client.revokedAt !== null;
              return (
                <li key={client.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="font-medium text-[#211914]">{client.name}</p>
                    <p className="text-xs text-[#34271F]/75">
                      {platformLabel(client.platform)} · paired {formatDateTime(client.createdAt)} · last seen{' '}
                      {formatRelative(client.lastSeenAt)}
                    </p>
                    <div className="mt-2">
                      <Badge tone={revoked ? 'outline' : 'accent'}>{revoked ? 'Revoked' : 'Active'}</Badge>
                    </div>
                  </div>
                  {revoked ? null : confirmId === client.id ? (
                    <div className="flex gap-2">
                      <Button variant="secondary" size="sm" onClick={() => setConfirmId(null)}>
                        Keep
                      </Button>
                      <Button size="sm" onClick={() => void handleRevoke(client.id)} disabled={revoke.isPending}>
                        {revoke.isPending ? 'Revoking…' : 'Confirm revoke'}
                      </Button>
                    </div>
                  ) : (
                    <Button variant="secondary" size="sm" onClick={() => setConfirmId(client.id)}>
                      Revoke
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {revoke.isError ? (
          <div className="mt-4">
            <QueryError error={revoke.error} title="Could not revoke this client" />
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
