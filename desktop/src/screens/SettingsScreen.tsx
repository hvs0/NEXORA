import { useEffect, useState } from 'react';
import { disable, enable, isEnabled } from '@tauri-apps/plugin-autostart';
import { native, type Settings } from '../lib/native';
import { Button, Card, Field, Notice, PageHeader, errorText } from '../components/ui';

export function SettingsScreen() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [apiUrl, setApiUrl] = useState('');
  const [autostart, setAutostart] = useState<boolean | null>(null);
  const [msg, setMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);

  useEffect(() => {
    void native.getSettings().then((s) => {
      setSettings(s);
      setApiUrl(s.apiBaseUrl);
    });
    void isEnabled().then(setAutostart).catch(() => setAutostart(false));
  }, []);

  async function save(next: { apiBaseUrl?: string; backgroundMode?: boolean }) {
    if (!settings) return;
    setMsg(null);
    try {
      const saved = await native.saveSettings(next.apiBaseUrl ?? settings.apiBaseUrl, next.backgroundMode ?? settings.backgroundMode);
      setSettings(saved);
      setApiUrl(saved.apiBaseUrl);
      setMsg({ kind: 'success', text: 'Saved.' });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  }

  async function toggleAutostart(on: boolean) {
    setMsg(null);
    try {
      if (on) await enable();
      else await disable();
      setAutostart(await isEnabled());
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  }

  async function forgetCredential() {
    setMsg(null);
    try {
      await native.clientClearCredential();
      setMsg({
        kind: 'success',
        text: 'Removed this PC’s credential from this computer. The device stays listed on the server until you revoke it under Paired devices.',
      });
    } catch (e) {
      setMsg({ kind: 'error', text: errorText(e) });
    }
  }

  if (!settings) return <p className="muted">Loading…</p>;

  return (
    <>
      <PageHeader title="Settings" />
      {msg ? <Notice kind={msg.kind}>{msg.text}</Notice> : null}
      <div className="stack">
        <Card>
          <h2>Server</h2>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void save({ apiBaseUrl: apiUrl });
            }}
          >
            <Field label="API base URL" hint="Example: http://localhost:4000/api/v1">
              <input value={apiUrl} onChange={(e) => setApiUrl(e.target.value)} />
            </Field>
            <div>
              <Button variant="primary" type="submit" disabled={apiUrl === settings.apiBaseUrl}>
                Save server address
              </Button>
            </div>
          </form>
        </Card>

        <Card>
          <h2>Background</h2>
          <label className="toggle">
            <input
              type="checkbox"
              checked={settings.backgroundMode}
              onChange={(e) => void save({ backgroundMode: e.target.checked })}
            />
            <span>Keep running in the system tray when the window is closed</span>
          </label>
          <label className="toggle">
            <input
              type="checkbox"
              checked={autostart === true}
              disabled={autostart === null}
              onChange={(e) => void toggleAutostart(e.target.checked)}
            />
            <span>Start NEXORA when I sign in to Windows (opens minimised to the tray)</span>
          </label>
        </Card>

        <Card>
          <h2>This PC’s credential</h2>
          <p className="muted small">
            Removes the stored client credential from this computer only. Use Paired devices to revoke it on the server.
          </p>
          <Button variant="danger" onClick={forgetCredential}>
            Forget credential on this PC
          </Button>
        </Card>
      </div>
    </>
  );
}
