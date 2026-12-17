'use client';

import { useEffect, useState } from 'react';

/** A clock that ticks once per second, used for countdowns. Keeps render pure (no Date.now in render). */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState<number>(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}
