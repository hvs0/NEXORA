import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { useAuth } from '../auth/AuthContext';
import { apiRequest } from '../lib/api';
import { formatBytes, formatDateTime, percent } from '../lib/format';
import { native, type TransferProgress } from '../lib/native';
import { usePoll } from '../lib/usePoll';
import {
  canCancel,
  canPause,
  canResume,
  isSentByMe,
  isVerified,
  mimeFromName,
  needsUpload,
  statusLabel,
  type TransferFile,
  type TransferSession,
  type TransferState,
} from '../lib/transfers';
import { lookupSentFile, rememberSentFiles } from '../lib/sentFiles';
import { Badge, Button, Card, Notice, PageHeader, ProgressBar, errorText } from '../components/ui';
import type { PairedClient } from './ClientsScreen';

const DOWNLOAD_DIR_KEY = 'nexora.downloadDir';
const sorted = (files: TransferFile[]) => [...files].sort((a, b) => a.index - b.index);
const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

type Tone = 'neutral' | 'good' | 'warn' | 'bad';
function statusTone(s: TransferState): Tone {
  if (s === 'COMPLETED') return 'good';
  if (s === 'FAILED' || s === 'CANCELLED') return 'bad';
  if (s === 'PAUSED' || s === 'INTERRUPTED') return 'warn';
  return 'neutral';
}

export function TransfersScreen() {
  const { userCall } = useAuth();
  const [myId, setMyId] = useState<string | null | undefined>(undefined);
  const [sessions, setSessions] = useState<TransferSession[] | null>(null);
  const [clients, setClients] = useState<PairedClient[]>([]);
  const [receiverId, setReceiverId] = useState('');
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [notice, setNotice] = useState<{ kind: 'error' | 'success' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState<string | null>(null);
  const [downloadDir, setDownloadDir] = useState<string | null>(() => localStorage.getItem(DOWNLOAD_DIR_KEY));
  const running = useRef<Set<string>>(new Set());

  useEffect(() => {
    void native.clientIdentity().then(setMyId).catch(() => setMyId(null));
    let unlisten: (() => void) | undefined;
    void native.onProgress((p: TransferProgress) => {
      setProgress((prev) => ({ ...prev, [p.fileId]: p.bytesDone }));
    }).then((u) => (unlisten = u));
    return () => unlisten?.();
  }, []);

  const refresh = useCallback(async () => {
    const page = await apiRequest<{ items: TransferSession[] }>('GET', '/transfers?page=1&limit=20', { auth: 'client' });
    setSessions(page.items);
  }, []);

  usePoll(refresh, 4000, Boolean(myId));

  usePoll(async () => {
    const list = await userCall<PairedClient[]>('GET', '/clients');
    setClients(list);
  }, 10_000);

  const nameOf = useMemo(() => {
    const m = new Map(clients.map((c) => [c.id, c.name]));
    return (id: string) => m.get(id) ?? (id === myId ? 'this PC' : 'another device');
  }, [clients, myId]);

  const receivers = clients.filter((c) => !c.revokedAt && c.id !== myId);

  /** Uploads every file the server has not fully received. Stops when the backend pauses or cancels the session. */
  async function runUpload(sessionId: string) {
    if (running.current.has(sessionId)) return;
    running.current.add(sessionId);
    try {
      let s = await apiRequest<TransferSession>('GET', `/transfers/${sessionId}`, { auth: 'client' });
      if (s.status === 'QUEUED') {
        s = await apiRequest<TransferSession>('POST', `/transfers/${sessionId}/connect`, { auth: 'client' });
      }
      for (const f of sorted(s.files)) {
        if (!needsUpload(f)) continue;
        const ref = lookupSentFile(localStorage, f.id);
        if (!ref) {
          throw new Error(`The original path of “${f.name}” is not known on this PC, so it cannot be uploaded again.`);
        }
        const out = await native.uploadFile(sessionId, f.id, ref.path, ref.size);
        if (out.outcome === 'Stopped') break;
      }
    } catch (e) {
      setNotice({ kind: 'error', text: errorText(e) });
    } finally {
      running.current.delete(sessionId);
      await refresh().catch(() => undefined);
    }
  }

  async function sendFiles() {
    if (!receiverId) {
      setNotice({ kind: 'error', text: 'Choose a paired device to send to first.' });
      return;
    }
    const picked = await open({ multiple: true, directory: false, title: 'Choose files to send' });
    if (!picked) return;
    const paths = Array.isArray(picked) ? picked : [picked];
    setBusy('send');
    setNotice({ kind: 'info', text: `Preparing ${paths.length} file(s): computing SHA-256…` });
    try {
      const digests: Array<{ path: string; name: string; sha256: string; size: number }> = [];
      for (const p of paths) {
        const d = await native.hashFile(p);
        digests.push({ path: p, name: baseName(p), ...d });
      }
      const session = await apiRequest<TransferSession>('POST', '/transfers', {
        auth: 'client',
        body: {
          receiverClientId: receiverId,
          files: digests.map((d) => ({ name: d.name, mimeType: mimeFromName(d.name), sizeBytes: d.size, sha256: d.sha256 })),
        },
      });
      const refs: Record<string, { path: string; size: number }> = {};
      sorted(session.files).forEach((f, i) => {
        refs[f.id] = { path: digests[i].path, size: digests[i].size };
      });
      rememberSentFiles(localStorage, refs);
      setNotice({ kind: 'info', text: `Sending ${digests.length} file(s) to ${nameOf(receiverId)}.` });
      await refresh();
      void runUpload(session.id);
    } catch (e) {
      setNotice({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(null);
    }
  }

  async function transferAction(s: TransferSession, action: 'pause' | 'resume' | 'cancel') {
    setBusy(`${s.id}:${action}`);
    setNotice(null);
    try {
      await apiRequest('POST', `/transfers/${s.id}/${action}`, { auth: 'client' });
      setConfirmCancel(null);
      if (action === 'resume' && isSentByMe(s, myId)) void runUpload(s.id);
      await refresh();
    } catch (e) {
      setNotice({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(null);
    }
  }

  async function chooseDownloadDir(): Promise<string | null> {
    const picked = await open({ directory: true, multiple: false, title: 'Choose a folder for received files' });
    if (!picked || Array.isArray(picked)) return null;
    localStorage.setItem(DOWNLOAD_DIR_KEY, picked);
    setDownloadDir(picked);
    return picked;
  }

  async function downloadFile(s: TransferSession, f: TransferFile) {
    const dir = downloadDir ?? (await chooseDownloadDir());
    if (!dir) return;
    setBusy(`${f.id}:download`);
    setNotice({ kind: 'info', text: `Downloading “${f.name}”…` });
    try {
      const saved = await native.downloadFile({
        transferId: s.id,
        fileId: f.id,
        name: f.name,
        size: Number(f.sizeBytes),
        sha256: f.sha256,
        destDir: dir,
      });
      setNotice({ kind: 'success', text: `Saved and checksum-verified: ${saved}` });
    } catch (e) {
      setNotice({ kind: 'error', text: errorText(e) });
    } finally {
      setBusy(null);
      await refresh().catch(() => undefined);
    }
  }

  if (myId === undefined) return <p className="muted">Loading…</p>;

  return (
    <>
      <PageHeader title="Transfers" subtitle="Files move directly between this PC and your paired devices. Every file is checked with SHA-256 before it is marked verified." />

      {myId === null ? (
        <Notice kind="info">This PC is not registered yet. Register it under Pair a phone before sending or receiving files.</Notice>
      ) : (
        <>
          <Card className="toolbar">
            <label className="field inline">
              <span className="field-label">Send to</span>
              <select value={receiverId} onChange={(e) => setReceiverId(e.target.value)} disabled={receivers.length === 0}>
                <option value="">{receivers.length ? 'Choose a device' : 'No paired devices'}</option>
                {receivers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <Button variant="primary" onClick={sendFiles} disabled={!receiverId || busy === 'send'}>
              {busy === 'send' ? 'Preparing…' : 'Send files…'}
            </Button>
            <div className="toolbar-right">
              <span className="muted small">
                Received files go to: <strong>{downloadDir ?? 'not chosen yet'}</strong>
              </span>
              <Button onClick={() => void chooseDownloadDir()}>Change folder</Button>
              <Button onClick={() => void refresh().catch((e) => setNotice({ kind: 'error', text: errorText(e) }))}>Refresh</Button>
            </div>
          </Card>

          {notice ? <Notice kind={notice.kind}>{notice.text}</Notice> : null}

          {sessions === null ? <p className="muted">Loading transfers…</p> : null}
          {sessions && sessions.length === 0 ? (
            <Card>
              <p className="muted">No transfers yet.</p>
            </Card>
          ) : null}

          <div className="stack">
            {sessions?.map((s) => {
              const sent = isSentByMe(s, myId);
              const live = s.files.reduce((n, f) => n + (progress[f.id] ?? Number(f.bytesReceived)), 0);
              const total = Number(s.totalBytes);
              const pct = percent(live, total);
              return (
                <Card key={s.id}>
                  <div className="row-main">
                    <div>
                      <h2 className="row-title">{sent ? `To ${nameOf(s.receiverId)}` : `From ${nameOf(s.senderId)}`}</h2>
                      <p className="muted small">
                        {s.files.length} file(s) · {formatBytes(s.totalBytes)} · started {formatDateTime(s.createdAt)}
                      </p>
                    </div>
                    <Badge tone={statusTone(s.status)}>{statusLabel(s.status)}</Badge>
                  </div>

                  <div className="progress-row">
                    <ProgressBar value={pct} label={`Transfer progress for ${s.id}`} />
                    <span className="small muted tabular">
                      {formatBytes(live)} of {formatBytes(total)} · {pct}%
                    </span>
                  </div>
                  {s.failureReason ? <Notice kind="error">{s.failureReason}</Notice> : null}

                  <div className="row-actions">
                    {canPause(s.status) ? (
                      <Button onClick={() => transferAction(s, 'pause')} disabled={busy !== null}>
                        Pause
                      </Button>
                    ) : null}
                    {canResume(s.status) ? (
                      <Button onClick={() => transferAction(s, 'resume')} disabled={busy !== null}>
                        Resume
                      </Button>
                    ) : null}
                    {canCancel(s.status) ? (
                      confirmCancel === s.id ? (
                        <>
                          <Button variant="danger" onClick={() => transferAction(s, 'cancel')} disabled={busy !== null}>
                            Confirm cancel
                          </Button>
                          <Button onClick={() => setConfirmCancel(null)}>Keep going</Button>
                        </>
                      ) : (
                        <Button onClick={() => setConfirmCancel(s.id)}>Cancel</Button>
                      )
                    ) : null}
                  </div>

                  <ul className="file-list">
                    {sorted(s.files).map((f) => (
                      <li key={f.id} className="file-row">
                        <div className="file-meta">
                          <span className="file-name" title={f.name}>
                            {f.name}
                          </span>
                          <span className="muted small tabular">
                            {formatBytes(f.sizeBytes)} · sha256 {f.sha256.slice(0, 12)}…
                          </span>
                        </div>
                        <div className="file-state">
                          {isVerified(f) ? <Badge tone="good">Verified</Badge> : <Badge tone={statusTone(s.status)}>{statusLabel(s.status)}</Badge>}
                          {!sent && isVerified(f) ? (
                            <Button onClick={() => downloadFile(s, f)} disabled={busy !== null}>
                              {busy === `${f.id}:download` ? 'Downloading…' : 'Download'}
                            </Button>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                </Card>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}
