import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError, apiRequest } from '../lib/api';
import { native } from '../lib/native';

export interface PublicUser {
  id: string;
  email: string;
  displayName: string;
}

interface AuthSessionResponse {
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresIn: number;
  user: PublicUser;
}

type Status = 'loading' | 'signedOut' | 'signedIn';

export interface AuthContextValue {
  status: Status;
  user: PublicUser | null;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  /** Calls a user-authenticated endpoint; refreshes the access token once on 401. */
  userCall: <T>(method: string, path: string, body?: unknown) => Promise<T>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [user, setUser] = useState<PublicUser | null>(null);
  // The access token lives only in memory. The refresh token lives in Windows Credential Manager.
  const accessToken = useRef<string | null>(null);
  const refreshing = useRef<Promise<boolean> | null>(null);

  const adopt = useCallback(async (session: AuthSessionResponse) => {
    accessToken.current = session.accessToken;
    await native.sessionStoreRefresh(session.refreshToken);
    setUser(session.user);
    setStatus('signedIn');
  }, []);

  const refresh = useCallback((): Promise<boolean> => {
    if (!refreshing.current) {
      refreshing.current = (async () => {
        try {
          const stored = await native.sessionLoadRefresh();
          if (!stored) return false;
          const session = await apiRequest<AuthSessionResponse>('POST', '/auth/refresh', {
            body: { refreshToken: stored },
          });
          await adopt(session);
          return true;
        } catch {
          await native.sessionClearRefresh().catch(() => undefined);
          accessToken.current = null;
          setUser(null);
          setStatus('signedOut');
          return false;
        } finally {
          refreshing.current = null;
        }
      })();
    }
    return refreshing.current;
  }, [adopt]);

  // Restore the session on launch.
  useEffect(() => {
    void refresh().then((ok) => {
      if (!ok) setStatus('signedOut');
    });
  }, [refresh]);

  const login = useCallback(
    async (email: string, password: string) => {
      const session = await apiRequest<AuthSessionResponse>('POST', '/auth/login', { body: { email, password } });
      await adopt(session);
    },
    [adopt],
  );

  const logout = useCallback(async () => {
    const stored = await native.sessionLoadRefresh().catch(() => null);
    if (stored) {
      // Best effort: the local sign-out must happen even if the server is unreachable.
      await apiRequest('POST', '/auth/logout', { body: { refreshToken: stored } }).catch(() => undefined);
    }
    await native.sessionClearRefresh().catch(() => undefined);
    accessToken.current = null;
    setUser(null);
    setStatus('signedOut');
  }, []);

  const userCall = useCallback(
    async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
      try {
        return await apiRequest<T>(method, path, { auth: 'user', token: accessToken.current, body });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401 && (await refresh())) {
          return apiRequest<T>(method, path, { auth: 'user', token: accessToken.current, body });
        }
        throw err;
      }
    },
    [refresh],
  );

  const value = useMemo<AuthContextValue>(
    () => ({ status, user, login, logout, userCall }),
    [status, user, login, logout, userCall],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
