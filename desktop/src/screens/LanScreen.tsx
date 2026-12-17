import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { open } from '@tauri-apps/plugin-dialog';
import { formatBytes, formatDateTime, formatCountdown } from '../lib/format';
import {
  FIREWALL_COMMAND,
  bindErrorText,
  lan,
  shortFingerprint,
  stateLabel,
  transferTotals,
  type FirewallStatus,
  type IncomingTransfer,
  type LanStatus,
  type OfferSnapshot,
  type PairedDevice,
  type PendingPairing,
} from '../lib/lan';
import { usePoll } from '../lib/usePoll';
import { Badge, Button, Card, Notice, PageHeader, ProgressBar, errorText } from '../components/ui';

/** Local (offline) network transfer: pairing, approvals, progress, history and offers. */
export function LanScreen() {
  const [status, setStatus] = useState<LanStatus | null>(null);
  const [firewall, setFirewall] = useState<FirewallStatus | null>(null);
  const [pending, setPending] = useState<PendingPairing[]>([]);
  const [devices, setDevices] = useState<PairedDevice[]>([]);
  const [transfers, setTransfers] = useState<IncomingTransfer[]>([]);
  const [offers, setOffers] = useState<OfferSnapshot[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  usePoll(async () => setStatus(await lan.status()), 3000);
  usePoll(async () => setPending(await lan.pendingPairings()), 2000);
  usePoll(async () => setTransfers(await lan.transfers()), 2000);
  usePoll(async () => setDevices(await lan.devices()), 5000);
  usePoll(async () => setOffers(await lan.offers()), 5000);
  usePoll(async () => setFirewall(await lan.firewallStatus()), 30000);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const pairedActive = devices.filter((d) => !d.revoked);

  return (
    <div className="screen">
      <PageHeader
        title="Local network"
        subtitle="Transfers between this laptop and a phone on the same Wi-Fi, without the internet or the NEXORA server."
      />
      {error ? <Notice kind="error">{error}</Notice> : null}

      <ServiceCard
        status={status}
        firewall={firewall}
        busy={busy}
        onStart={() => run(async () => setStatus(await lan.start()))}
        onStop={() => run(async () => setStatus(await lan.stop()))}
      />
      <PairingCard
        pending={pending}
        busy={busy}
        onChanged={() => void lan.pendingPairings().then(setPending)}
        run={run}
        lanRunning={Boolean(status?.running)}
      />
      <DevicesCard devices={devices} run={run} />
      <IncomingCard transfers={transfers} run={run} />
      <OffersCard devices={pairedActive} offers={offers} run={run} />
    </div>
  );
}

interface RunProps {
  run: (action: () => Promise<unknown>) => Promise<void>;
}

function ServiceCard({
  status,
  firewall,
  busy,
  onStart,
  onStop,
}: {
  status: LanStatus | null;
  firewall: FirewallStatus | null;
  busy: boolean;
  onStart: () => void;
  onStop: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <Card>
      <div className="card-head">
        <h2>Service</h2>
        {status ? (
          <Badge tone={status.running ? 'good' : 'neutral'}>{status.running ? 'Listening' : 'Stopped'}</Badge>
        ) : null}
      </div>
      {!status ? (
        <p className="muted">Checking the service…</p>
      ) : (
        <>
          <p className="muted small">
            Listening on {status.listening.length ? status.listening.join(', ') : 'no local addresses'} · port {status.port}
            {status.advertised ? ' · visible to phones on this network' : ' · not advertised (phones can still pair with the QR code)'}
          </p>
          <p className="muted small">Laptop fingerprint: <code>{shortFingerprint(status.fingerprint)}</code></p>
          <p className="muted small">Received files are saved to: {status.inbox}</p>
          {status.bindErrors.map((e) => (
            <Notice key={e.address} kind="error">
              {e.address}: {bindErrorText(e.reason)}
            </Notice>
          ))}
          <div className="row">
            {status.running ? (
              <Button onClick={onStop} disabled={busy}>Stop service</Button>
            ) : (
              <Button variant="primary" onClick={onStart} disabled={busy}>Start service</Button>
            )}
          </div>
        </>
      )}
      {firewall && firewall.checked && !firewall.ruleFound ? (
        <Notice kind="info">
          Windows Firewall has no NEXORA LAN rule. Phones on your private network may be unable to connect. An administrator
          can allow it by running this in an elevated command prompt:
          <code className="block">{FIREWALL_COMMAND}</code>
          <Button
            onClick={() => {
              void navigator.clipboard?.writeText(FIREWALL_COMMAND);
              setCopied(true);
            }}
          >
            {copied ? 'Copied' : 'Copy command'}
          </Button>
        </Notice>
      ) : null}
      {firewall && !firewall.checked ? <p className="muted small">Firewall status unavailable: {firewall.detail}</p> : null}
    </Card>
  );
}

function PairingCard({
  pending,
  busy,
  onChanged,
  run,
  lanRunning,
}: RunProps & { pending: PendingPairing[]; busy: boolean; onChanged: () => void; lanRunning: boolean }) {
  const [qr, setQr] = useState<string | null>(null);
  const [codeText, setCodeText] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [addresses, setAddresses] = useState<string[]>([]);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const remaining = expiresAt ? Math.max(0, Math.round((expiresAt - now) / 1000)) : 0;
  const expired = expiresAt !== null && remaining === 0;

  return (
    <Card>
      <h2>Pair a phone</h2>
      <p className="muted small">
        Scan the code with NEXORA on your phone. The phone then waits here until you confirm the request below. Check that the
        fingerprint on the phone matches the laptop fingerprint shown above.
      </p>
      <div className="row">
        <Button
          variant="primary"
          disabled={busy || !lanRunning}
          onClick={() =>
            void run(async () => {
              const code = await lan.beginPairing();
              setQr(await QRCode.toDataURL(code.payload, { width: 240, margin: 2 }));
              setCodeText(code.payload);
              setCopied(false);
              setAddresses(code.addresses);
              setExpiresAt(Date.now() + code.expiresInSeconds * 1000);
            })
          }
        >
          Show pairing code
        </Button>
        {!lanRunning ? <span className="muted small">Start the service first.</span> : null}
      </div>
      {qr && !expired ? (
        <div className="qr-block">
          <img src={qr} alt="Pairing code for a phone" width={240} height={240} />
          <p className="muted small">
            Expires in {formatCountdown(remaining)} · addresses in code: {addresses.join(', ')}
          </p>
          {codeText ? (
            <details>
              <summary className="small">Can't scan? Type this code on the phone instead</summary>
              <textarea
                readOnly
                className="mono small"
                rows={4}
                style={{ width: '100%' }}
                value={codeText}
                aria-label="Pairing code text"
                onFocus={(e) => e.currentTarget.select()}
              />
              <div className="row">
                <Button
                  onClick={() => {
                    if (codeText) {
                      void navigator.clipboard.writeText(codeText).then(() => setCopied(true));
                    }
                  }}
                >
                  {copied ? 'Copied' : 'Copy code'}
                </Button>
              </div>
            </details>
          ) : null}
        </div>
      ) : null}
      {expired ? <p className="muted small">That code has expired. Show a new one to pair.</p> : null}

      <h3>Waiting for your confirmation</h3>
      {pending.length === 0 ? <p className="muted small">No phone is waiting.</p> : null}
      <ul className="list">
        {pending.map((p) => (
          <li key={p.requestId} className="list-row">
            <div>
              <strong>{p.deviceName}</strong>
              <div className="muted small">Requested {formatDateTime(new Date(p.requestedAt * 1000).toISOString())}</div>
            </div>
            <div className="row">
              <Button
                variant="primary"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await lan.confirmPairing(p.requestId);
                    onChanged();
                  })
                }
              >
                Confirm
              </Button>
              <Button
                variant="danger"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await lan.declinePairing(p.requestId);
                    onChanged();
                  })
                }
              >
                Decline
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function DevicesCard({ devices, run }: RunProps & { devices: PairedDevice[] }) {
  const [confirming, setConfirming] = useState<string | null>(null);
  return (
    <Card>
      <h2>Paired phones</h2>
      {devices.length === 0 ? <p className="muted small">No phone is paired yet.</p> : null}
      <ul className="list">
        {devices.map((d) => (
          <li key={d.id} className="list-row">
            <div>
              <strong>{d.name}</strong>
              <div className="muted small">
                Paired {formatDateTime(new Date(d.pairedAt * 1000).toISOString())} · {d.revoked ? 'Revoked' : 'Active'}
              </div>
            </div>
            {d.revoked ? null : confirming === d.id ? (
              <div className="row">
                <Button variant="danger" onClick={() => void run(async () => { await lan.revokeDevice(d.id); setConfirming(null); })}>
                  Confirm revoke
                </Button>
                <Button onClick={() => setConfirming(null)}>Cancel</Button>
              </div>
            ) : (
              <Button onClick={() => setConfirming(d.id)}>Revoke</Button>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function IncomingCard({ transfers, run }: RunProps & { transfers: IncomingTransfer[] }) {
  return (
    <Card>
      <h2>Incoming from phones</h2>
      {transfers.length === 0 ? <p className="muted small">Nothing received yet.</p> : null}
      <ul className="list">
        {transfers.map((t) => {
          const totals = transferTotals(t);
          return (
            <li key={t.id} className="list-row stack">
              <div className="row-between">
                <span>
                  <strong>{t.files.map((f) => f.name).join(', ')}</strong>{' '}
                  <Badge tone={t.state === 'completed' ? 'good' : t.state === 'pending' ? 'warn' : 'neutral'}>
                    {stateLabel(t.state)}
                  </Badge>
                </span>
                <span className="muted small">{formatBytes(totals.total)}</span>
              </div>
              {t.state === 'active' ? (
                <>
                  <ProgressBar value={totals.percent} label={`Receiving ${t.files[0]?.name ?? 'file'}`} />
                  <div className="row-between">
                    <span className="muted small">
                      {formatBytes(totals.done)} of {formatBytes(totals.total)} · {totals.percent}%
                    </span>
                    <Button variant="danger" onClick={() => void run(() => lan.cancelTransfer(t.id))}>Cancel</Button>
                  </div>
                </>
              ) : null}
              {t.state === 'pending' ? (
                <div className="row">
                  <Button variant="primary" onClick={() => void run(() => lan.decideTransfer(t.id, true))}>Accept</Button>
                  <Button variant="danger" onClick={() => void run(() => lan.decideTransfer(t.id, false))}>Decline</Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function OffersCard({ devices, offers, run }: RunProps & { devices: PairedDevice[]; offers: OfferSnapshot[] }) {
  const [target, setTarget] = useState<string>('');
  const chosen = devices.some((d) => d.id === target) ? target : (devices[0]?.id ?? '');
  return (
    <Card>
      <h2>Send files to a phone</h2>
      {devices.length === 0 ? (
        <p className="muted small">Pair a phone first.</p>
      ) : (
        <div className="row">
          <select aria-label="Phone to send to" value={chosen} onChange={(e) => setTarget(e.target.value)}>
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <Button
            variant="primary"
            onClick={() =>
              void run(async () => {
                const picked = await open({ multiple: true, directory: false, title: 'Choose files to send to the phone' });
                if (!picked) return;
                const paths = Array.isArray(picked) ? picked : [picked];
                if (paths.length) await lan.offerFiles(chosen, paths);
              })
            }
          >
            Choose files
          </Button>
        </div>
      )}
      <ul className="list">
        {offers.map((o) => (
          <li key={o.id} className="list-row">
            <div>
              <strong>{o.files.map((f) => f.name).join(', ')}</strong>
              <div className="muted small">
                {o.cancelled ? 'Cancelled' : 'Available to the phone until cancelled'} · {formatBytes(o.files.reduce((s, f) => s + f.size, 0))}
              </div>
            </div>
            {o.cancelled ? null : <Button onClick={() => void run(() => lan.cancelOffer(o.id))}>Cancel</Button>}
          </li>
        ))}
      </ul>
    </Card>
  );
}
