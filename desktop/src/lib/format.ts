const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

/** Human-readable byte count. Accepts the string form the backend uses for 64-bit sizes. */
export function formatBytes(value: string | number): string {
  const n = typeof value === 'string' ? Number(value) : value;
  if (!Number.isFinite(n) || n < 0) return '0 B';
  let v = n;
  let i = 0;
  while (v >= 1024 && i < UNITS.length - 1) {
    v /= 1024;
    i++;
  }
  const digits = i === 0 ? 0 : v < 10 ? 2 : 1;
  return `${v.toFixed(digits)} ${UNITS[i]}`;
}

/** Whole seconds left until `expiresAt`, never negative. */
export function secondsUntil(expiresAt: string, now: number = Date.now()): number {
  const t = Date.parse(expiresAt);
  if (Number.isNaN(t)) return 0;
  return Math.max(0, Math.ceil((t - now) / 1000));
}

/** mm:ss countdown text. */
export function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

/** Percent 0-100 for a progress bar. Division by zero yields 0. */
export function percent(done: string | number, total: string | number): number {
  const d = Number(done);
  const t = Number(total);
  if (!t || !Number.isFinite(d) || !Number.isFinite(t)) return 0;
  return Math.min(100, Math.max(0, Math.round((d / t) * 100)));
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
