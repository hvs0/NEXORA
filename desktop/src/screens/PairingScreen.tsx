import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { useAuth } from '../auth/AuthContext';
import { native } from '../lib/native';
import { formatCountdown, formatDateTime, secondsUntil } from '../lib/format';
import { pairingPayload } from '../lib/pairing';
import { Badge, Button, Card, Field, Notice, PageHeader, errorText } from '../components/ui';
import type { PairedClient } from './ClientsScreen';

interface PairingToken {
  token: string;
  expiresAt: string;
  payload?: string;
}

export function PairingScreen() {
  const { userCall } = useAuth();
  const [pending, setPending] = useState<{ token: string; payload: string; expiresAt: string } | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [knownIds, setKnownIds] = useState<Set<string>>(new Set());
  const [paired, setPaired] = useState<PairedClient | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const remaining = pending ? secondsUntil(pending.expiresAt, now) : 0;
  const expired = pending !== null && remaining === 0;

  // Countdown tick.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  async function createCode() {
    setBusy(true);
    setError(null);
    setPaired(null);
    try {
      const [created, clients] = await Promise.all([
        userCall<PairingToken>('POST', '/pairing/tokens'),
        userCall<PairedClient[]>('GET', '/clients'),
      ]);
      setKnownIds(new Set(clients.map((c) => c.id)));
      const payload = created.payload ?? pairingPayload(created.token);
      setQr(await QRCode.toDataURL(payload, { width: 280, margin: 2, color: { dark: '#211914', light: '#FFFEFC' } }));
      setPending({ token: created.token, payload, expiresAt: created.expiresAt });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  // Poll the paired list while a code is live; report the first client that was not there before.
  useEffect(() => {
    if (!pending || expired || paired) return;
    let stopped = false;
    const id = setInterval(async () => {
      try {
        const clients = await userCall<PairedClient[]>('GET', '/clients');
        const fresh = clients.find((c) => !knownIds.has(c.id) && !c.revokedAt && c.platform === 'ANDROID');
        if (fresh && !stopped) {
          setPaired(fresh);
          setPending(null);
          setQr(null);
        }
      } catch {
        // Keep polling; a transient failure should not dismiss the code.
      }
    }, 3000);
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, [pending, expired, paired, knownIds, userCall]);

  const qrAlt = useMemo(() => (pending ? `Pairing code, expires in ${formatCountdown(remaining)}` : ''), [pending, remaining]);

  return (
    <>
      <PageHeader
        title="Pair a phone"
        subtitle="Create a code, then scan it from the NEXORA app on your phone. Codes are single-use and expire."
      />
      <div className="grid-2">
        <Card className="pairing-card">
          {!pending && !paired ? (
            <div className="stack-lg">
              <p>Generate a one-time code to pair your Android phone with this PC.</p>
              <Button variant="primary" onClick={createCode} disabled={busy}>
                {busy ? 'Creating code…' : 'Create pairing code'}
              </Button>
            </div>
          ) : null}

          {pending && !expired ? (
            <div className="stack-lg qr-wrap">
              {qr ? <img className="qr" src={qr} alt={qrAlt} width={280} height={280} /> : null}
              <div className="countdown" aria-live="off">
                Expires in <strong>{formatCountdown(remaining)}</strong>
              </div>
              <p className="muted small">Waiting for your phone to scan this code…</p>
              <Button onClick={createCode} disabled={busy}>
                Replace code
              </Button>
            </div>
          ) : null}

          {pending && expired ? (
            <div className="stack-lg">
              <Notice kind="info">This code has expired. Create a new one to pair.</Notice>
              <Button variant="primary" onClick={createCode} disabled={busy}>
                Create new code
              </Button>
            </div>
          ) : null}

          {paired ? (
            <div className="stack-lg">
              <Badge tone="good">Paired</Badge>
              <h2>{paired.name}</h2>
              <p className="muted">Paired {formatDateTime(paired.createdAt)}. You can manage it under Paired devices.</p>
              <Button onClick={createCode} disabled={busy}>
                Pair another phone
              </Button>
            </div>
          ) : null}

          {error ? <Notice kind="error">{error}</Notice> : null}
        </Card>

        <ThisPcCard />
      </div>
    </>
  );
}

/** Registers this PC as a paired client so it can send and receive transfers. */
function ThisPcCard() {
  const { userCall } = useAuth();
  const [clientId, setClientId] = useState<string | null | undefined>(undefined);
  const [name, setName] = useState('NEXORA on this PC');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  useEffect(() => {
    void native.clientIdentity().then(setClientId).catch(() => setClientId(null));
  }, []);

  async function register() {
    setBusy(true);
    setMsg(null);
    try {
      const created = await userCall<PairingToken>('POST', '/pairing/tokens');
      const res = await native.clientRegisterThisPc(created.token, name);
      setClientId(res.clientId);
      setMsg({ kind: 'success', text: 'This PC is registered. Its credential is stored in Windows Credential Manager.' });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h2>This PC</h2>
      {clientId ? (
        <p>
          <Badge tone="good">Registered</Badge>
        </p>
      ) : (
        <p className="muted">Not registered yet. Registration is required before this PC can send or receive files.</p>
      )}
      {!clientId ? (
        <div className="stack">
          <Field label="Name shown on your phone">
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
          </Field>
          <Button variant="primary" onClick={register} disabled={busy || !name.trim()}>
            {busy ? 'Registering…' : 'Register this PC'}
          </Button>
        </div>
      ) : null}
      {msg ? <Notice kind={msg.kind}>{msg.text}</Notice> : null}
    </Card>
  );
}
