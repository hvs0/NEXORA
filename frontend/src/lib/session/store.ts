import type { BrowserSession, PublicUser } from '@/lib/api/types';

/**
 * In-memory session store. The access token lives only in this JavaScript module:
 * it is never written to localStorage, sessionStorage or a cookie, so a page reload
 * or new tab starts with status "loading" until the httpOnly refresh cookie is exchanged.
 */
export type SessionStatus = 'loading' | 'authenticated' | 'anonymous';

export interface SessionSnapshot {
  status: SessionStatus;
  accessToken: string | null;
  user: PublicUser | null;
}

let snapshot: SessionSnapshot = { status: 'loading', accessToken: null, user: null };
const listeners = new Set<() => void>();

export function getSessionSnapshot(): SessionSnapshot {
  return snapshot;
}

export function subscribeSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function publish(next: SessionSnapshot): void {
  snapshot = next;
  for (const listener of listeners) listener();
}

export function setAuthenticated(session: BrowserSession): void {
  publish({ status: 'authenticated', accessToken: session.accessToken, user: session.user });
}

export function setAnonymous(): void {
  publish({ status: 'anonymous', accessToken: null, user: null });
}

export function getAccessToken(): string | null {
  return snapshot.accessToken;
}

/** Test helper: resets the module-level store between tests. */
export function resetSessionStoreForTests(): void {
  snapshot = { status: 'loading', accessToken: null, user: null };
  listeners.clear();
}
