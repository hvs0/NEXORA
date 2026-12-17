'use client';

import Link from 'next/link';
import { Suspense } from 'react';
import { useRouter, useSearchParams, usePathname } from 'next/navigation';
import { PageHeader } from '@/components/site/page-header';
import { LocalTransferNotice } from '@/components/site/local-transfer-notice';
import { TransferErrorState } from '@/components/site/transfer-access-notice';
import { TransferStatusBadge, ProgressBar } from '@/components/site/transfer-status';
import { EmptyState } from '@/components/site/empty-state';
import { Pagination } from '@/components/site/pagination';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useTransfers } from '@/lib/api/hooks';
import { parseLimitParam, parsePageParam } from '@/lib/api/schemas';
import { formatBytes, formatDateTime, transferPercent } from '@/lib/format';

const LIMIT = 20;

export default function TransfersPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64 w-full" />}>
      <TransfersView />
    </Suspense>
  );
}

function TransfersView() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const page = parsePageParam(searchParams.get('page'));
  const limit = parseLimitParam(searchParams.get('limit'), LIMIT);
  const transfers = useTransfers(page, limit);

  function goToPage(next: number) {
    const params = new URLSearchParams(searchParams.toString());
    params.set('page', String(next));
    params.set('limit', String(limit));
    router.push(`${pathname}?${params.toString()}`);
  }

  return (
    <div className="flex flex-col gap-10">
      <PageHeader
        eyebrow="Transfers"
        title="Transfer history"
        description="Each row is a transfer record stored by the API. Byte counts come from the server, and you can open a record to see its files and checksums."
      />
      <LocalTransferNotice />

      {transfers.isPending ? (
        <Skeleton className="h-64 w-full" />
      ) : transfers.isError ? (
        <TransferErrorState error={transfers.error} onRetry={() => void transfers.refetch()} />
      ) : transfers.data.items.length === 0 ? (
        <EmptyState title="No transfers recorded">
          When a transfer is started from the desktop or Android app, its status, progress and checksums appear here.
        </EmptyState>
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="border-b border-[#D8C2A4]/70 bg-[#EFE7DC]/60 text-xs uppercase tracking-[0.14em] text-[#34271F]/75">
                <tr>
                  <th scope="col" className="px-5 py-3 font-medium">Status</th>
                  <th scope="col" className="px-5 py-3 font-medium">Files</th>
                  <th scope="col" className="px-5 py-3 font-medium">Progress</th>
                  <th scope="col" className="px-5 py-3 font-medium">Created</th>
                  <th scope="col" className="px-5 py-3 font-medium"><span className="sr-only">Open</span></th>
                </tr>
              </thead>
              <tbody>
                {transfers.data.items.map((transfer) => {
                  const percent = transferPercent(transfer.transferredBytes, transfer.totalBytes);
                  return (
                    <tr key={transfer.id} className="border-b border-[#D8C2A4]/50 last:border-0">
                      <td className="px-5 py-4 align-middle"><TransferStatusBadge state={transfer.status} /></td>
                      <td className="px-5 py-4 align-middle text-[#211914]">{transfer.files.length}</td>
                      <td className="px-5 py-4 align-middle">
                        <div className="flex min-w-[220px] flex-col gap-2">
                          <span className="text-xs text-[#34271F]/80">
                            {formatBytes(transfer.transferredBytes)} of {formatBytes(transfer.totalBytes)} · {percent.toFixed(0)}%
                          </span>
                          <ProgressBar percent={percent} label={`Transfer ${transfer.id} progress`} />
                        </div>
                      </td>
                      <td className="px-5 py-4 align-middle text-[#34271F]/85">{formatDateTime(transfer.createdAt)}</td>
                      <td className="px-5 py-4 text-right align-middle">
                        <Link href={`/transfers/${transfer.id}`} className="text-[#987552] underline-offset-4 hover:underline">
                          Details
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {transfers.data && transfers.data.total > 0 ? (
        <Pagination page={transfers.data.page} limit={transfers.data.limit} total={transfers.data.total} onPageChange={goToPage} disabled={transfers.isFetching} />
      ) : null}
    </div>
  );
}
