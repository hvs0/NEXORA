const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

/** Formats a decimal byte count string (as the API returns it) for humans. */
export function formatBytes(value: string | number | bigint): string {
  let bytes: number;
  try {
    bytes = Number(typeof value === 'bigint' ? value : BigInt(value));
  } catch {
    return '—';
  }
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  let unit = 0;
  let amount = bytes;
  while (amount >= 1024 && unit < BYTE_UNITS.length - 1) {
    amount /= 1024;
    unit += 1;
  }
  const digits = unit === 0 || amount >= 100 ? 0 : 1;
  return `${amount.toFixed(digits)} ${BYTE_UNITS[unit]}`;
}

/** Percentage (0-100) of transferred bytes, using BigInt so large sizes stay exact. */
export function transferPercent(transferred: string, total: string): number {
  try {
    const t = BigInt(total);
    if (t <= 0n) return 0;
    const done = BigInt(transferred);
    const clamped = done > t ? t : done < 0n ? 0n : done;
    return Number((clamped * 10000n) / t) / 100;
  } catch {
    return 0;
  }
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

/** "just now", "12 min ago", "3 h ago", "2 d ago", otherwise a date. */
export function formatRelative(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return 'Never';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '—';
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days < 14) return `${days} d ago`;
  return formatDateTime(iso);
}

export function buildQuery(params: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, String(value));
  }
  const text = search.toString();
  return text.length > 0 ? `?${text}` : '';
}

const TRANSFER_STATE_LABELS: Record<string, string> = {
  QUEUED: 'Queued',
  CONNECTING: 'Connecting',
  TRANSFERRING: 'Transferring',
  VERIFYING: 'Verifying',
  COMPLETED: 'Completed',
  PAUSED: 'Paused',
  CANCELLED: 'Cancelled',
  FAILED: 'Failed',
  INTERRUPTED: 'Interrupted',
};

export function transferStateLabel(state: string): string {
  return TRANSFER_STATE_LABELS[state] ?? state;
}

const DEVICE_CATEGORY_LABELS: Record<string, string> = {
  SMARTWATCH: 'Smartwatch',
  TWS_EARBUDS: 'Earbuds',
  HEADPHONES: 'Headphones',
  FITNESS_BAND: 'Fitness band',
  OTHER: 'Other',
};

export function deviceCategoryLabel(category: string): string {
  return DEVICE_CATEGORY_LABELS[category] ?? category;
}

const METRIC_LABELS: Record<string, string> = {
  STEPS: 'Steps',
  HEART_RATE: 'Heart rate (bpm)',
  SPO2: 'SpO₂ (%)',
  CALORIES: 'Calories (kcal)',
  DISTANCE_METERS: 'Distance (m)',
  SLEEP_MINUTES: 'Sleep (min)',
  BATTERY_PERCENT: 'Battery (%)',
  LEFT_EARBUD_BATTERY: 'Left earbud battery (%)',
  RIGHT_EARBUD_BATTERY: 'Right earbud battery (%)',
  CASE_BATTERY: 'Case battery (%)',
};

export function metricLabel(metric: string): string {
  return METRIC_LABELS[metric] ?? metric;
}
