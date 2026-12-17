import { ApiError } from '@/lib/api/errors';
import { Alert } from '@/components/ui/alert';
import { QueryError } from './query-error';

/**
 * The transfer endpoints accept only paired-client credentials (`Client <id>:<secret>`), which only the
 * desktop and Android apps hold. A browser session with a user JWT is rejected with 401 by design.
 * This shows that fact instead of an empty list that would look like "no transfers".
 */
export function TransferErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  if (error instanceof ApiError && error.status === 401) {
    return (
      <Alert tone="warning" title="Transfer history is not available in the browser.">
        Transfers are recorded per paired device, and the API authorises them with that device&apos;s credential. This browser
        session does not hold one, so the API refuses the request. Open the NEXORA desktop or Android app to view and manage
        transfers.
      </Alert>
    );
  }
  return <QueryError error={error} onRetry={onRetry} title="Could not load transfers" />;
}
