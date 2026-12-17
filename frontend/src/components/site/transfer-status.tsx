import { Badge } from '@/components/ui/badge';
import { transferStateLabel } from '@/lib/format';

export function TransferStatusBadge({ state }: { state: string }) {
  const tone = state === 'COMPLETED' ? 'strong' : state === 'FAILED' || state === 'CANCELLED' ? 'outline' : 'accent';
  return <Badge tone={tone}>{transferStateLabel(state)}</Badge>;
}

export function ProgressBar({ percent, label }: { percent: number; label: string }) {
  const clamped = Math.min(100, Math.max(0, percent));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
      className="h-1.5 w-full overflow-hidden rounded-full bg-[#EFE7DC]"
    >
      <div className="h-full rounded-full bg-[#987552] transition-[width] duration-500" style={{ width: `${clamped}%` }} />
    </div>
  );
}
