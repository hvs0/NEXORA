import { useState, type FormEvent } from 'react';
import { useAuth } from '../auth/AuthContext';
import { Button, Field, Notice, errorText } from '../components/ui';

export function LoginScreen() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email.trim(), password);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <div className="login-card">
        <div className="wordmark wordmark-large" aria-label="NEXORA">
          <span className="wordmark-name">NEXORA</span>
          <span className="wordmark-sub">Desktop</span>
        </div>
        <h1>Sign in</h1>
        <p className="muted">Use your NEXORA account. Your session is kept in Windows Credential Manager.</p>
        <form onSubmit={onSubmit} className="stack">
          <Field label="Email">
            <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </Field>
          <Field label="Password">
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </Field>
          {error ? <Notice kind="error">{error}</Notice> : null}
          <Button variant="primary" type="submit" disabled={busy || !email || !password}>
            {busy ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>
      </div>
    </div>
  );
}
