'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@/lib/api/errors';
import { bootstrapSession } from '@/lib/session/client';

/** Errors that will not change on retry, so TanStack Query should not repeat them. */
function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && ['unauthorized', 'forbidden', 'not_found', 'validation', 'conflict'].includes(error.kind)) {
    return false;
  }
  return failureCount < 2;
}

export function AppProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 30_000, retry: shouldRetry, refetchOnWindowFocus: false },
          mutations: { retry: false },
        },
      }),
  );

  useEffect(() => {
    // Restores the session from the httpOnly refresh cookie. Safe under React StrictMode: refreshes are single-flight.
    void bootstrapSession();
  }, []);

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
