import { useEffect, useRef } from 'react';

/** Runs `fn` now and then every `ms` while `enabled`. Stops cleanly on unmount. */
export function usePoll(fn: () => Promise<unknown> | unknown, ms: number, enabled = true): void {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        await latest.current();
      } catch {
        // Screens surface their own errors; polling keeps going.
      }
      if (!cancelled) timer = setTimeout(tick, ms);
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [ms, enabled]);
}
