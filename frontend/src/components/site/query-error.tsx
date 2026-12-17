'use client';

import { ApiError, friendlyMessage } from '@/lib/api/errors';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { API_BASE_URL } from '@/lib/env';

/** Shows an honest error state with a retry action. Never substitutes placeholder data. */
export function QueryError({ error, onRetry, title = 'Could not load this data' }: { error: unknown; onRetry?: () => void; title?: string }) {
  const apiError = error instanceof ApiError ? error : null;
  const message = apiError?.message ?? friendlyMessage('unknown');
  return (
    <Alert tone="warning" title={title} className="flex flex-col gap-3">
      <span>{message}</span>
      {apiError?.kind === 'network' ? (
        <span className="text-xs text-[#34271F]/75">Expected API base URL: {API_BASE_URL}</span>
      ) : null}
      {onRetry ? (
        <div>
          <Button variant="secondary" size="sm" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : null}
    </Alert>
  );
}
