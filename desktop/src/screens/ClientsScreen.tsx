import { useEffect, useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import { native } from '../lib/native';
import { formatDateTime } from '../lib/format';
import { usePoll } from '../lib/usePoll';
import { Badge, Button, Card, Notice, PageHeader, errorText } from '../components/ui';

export interface PairedClient {
  id: string;
  name: string;
  platform: 'ANDROID' | 'WINDOWS';
  lastSeenAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export function ClientsScreen() {
  const { userCall } = useAuth();
  const [clients, setClients] = useState<PairedClient[] | null>(null);
  const [myId, setMyId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void native.clientIdentity().then(setMyId).catch(() => setMyId(null));
  }, []);

  usePoll(async () => {
    const list = await userCall<PairedClient[]>('GET', '/clients');
    setClients(list);
  }, 10_000);

  async function revoke(c: PairedClient) {
    setBusyId(c.id);
    setError(null);
    try {
      await userCall('DELETE', `/clients/${c.id}`);
      if (c.id === myId) {
        // Revoking this PC invalidates its credential; forget it locally too.
        await native.clientClearCredential();
        setMyId(null);
      }
      setConfirming(null);
      setClients(await userCall<PairedClient[]>('GET', '/clients'));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <PageHeader title="Paired devices" subtitle="Phones and PCs linked to your account. Revoking a device cancels its active transfers." />
      {error ? <Notice kind="error">{error}</Notice> : null}
      {clients === null ? <p className="muted">Loading…</p> : null}
      {clients && clients.length === 0 ? <Card><p className="muted">No devices yet. Pair a phone to get started.</p></Card> : null}
      <div className="stack">
        {clients?.map((c) => {
          const revoked = c.revokedAt !== null;
          return (
            <Card key={c.id} className="row-card">
              <div className="row-main">
                <div>
                  <h2 className="row-title">
                    {c.name} {c.id === myId ? <Badge tone="neutral">This PC</Badge> : null}
                  </h2>
                  <p className="muted small">
                    {c.platform === 'ANDROID' ? 'Android phone' : 'Windows PC'} · Paired {formatDateTime(c.createdAt)} · Last seen{' '}
                    {formatDateTime(c.lastSeenAt)}
                  </p>
                </div>
                <div className="row-actions">
                  {revoked ? (
                    <Badge tone="bad">Revoked</Badge>
                  ) : confirming === c.id ? (
                    <>
                      <Button variant="danger" onClick={() => revoke(c)} disabled={busyId === c.id}>
                        {busyId === c.id ? 'Revoking…' : 'Confirm revoke'}
                      </Button>
                      <Button onClick={() => setConfirming(null)}>Keep</Button>
                    </>
                  ) : (
                    <>
                      <Badge tone="good">Active</Badge>
                      <Button onClick={() => setConfirming(c.id)}>Revoke</Button>
                    </>
                  )}
                </div>
              </div>
            </Card>
          );
        })}
      </div>
    </>
  );
}
