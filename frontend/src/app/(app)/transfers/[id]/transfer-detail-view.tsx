'use client';

import Link from 'next/link';
import { PageHeader } from '@/components/site/page-header';
import { LocalTransferNotice } from '@/components/site/local-transfer-notice';
import { TransferErrorState } from '@/components/site/transfer-access-notice';
import { TransferStatusBadge, ProgressBar } from '@/components/site/transfer-status';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useTransfer } from '@/lib/api/hooks';
import { formatBytes, formatDateTime, transferPercent } from '@/lib/format';

export function TransferDetailView({ id }: { id: string }) {
  const transfer = useTransfer(id);

  return (
    <div className="flex flex-col gap-10">
      <PageHeader
        eyebrow="Transfer"
        title="Transfer details"
        description="Read-only record. Pause, resume or cancel from the desktop or Android app that owns the transfer."
        actions={
          <Link href="/transfers" className="inline-flex h-9 items-center rounded-full border border-[#B5A18C] bg-[#FFFEFC] px-4 text-sm text-[#34271F] hover:bg-[#EFE7DC]">
            Back to transfers
          </Link>
        }
      />
      <LocalTransferNotice />

      {transfer.isPending ? (
        <Skeleton className="h-96 w-full" />
      ) : transfer.isError ? (
        <TransferErrorState error={transfer.error} onRetry={() => void transfer.refetch()} />
      ) : (
        <>
          <div className="grid gap-6 md:grid-cols-3">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Status</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <TransferStatusBadge state={transfer.data.status} />
                {transfer.data.failureReason ? (
                  <p className="text-sm text-[#211914]">Reason: {transfer.data.failureReason}</p>
                ) : null}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Progress</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <p className="text-sm text-[#211914]">
                  {formatBytes(transfer.data.transferredBytes)} of {formatBytes(transfer.data.totalBytes)}
                </p>
                <ProgressBar
                  percent={transferPercent(transfer.data.transferredBytes, transfer.data.totalBytes)}
                  label="Overall transfer progress"
                />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Timeline</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-2 text-sm text-[#34271F]/85">
                <p>Created: {formatDateTime(transfer.data.createdAt)}</p>
                <p>Updated: {formatDateTime(transfer.data.updatedAt)}</p>
                <p>Completed: {formatDateTime(transfer.data.completedAt)}</p>
              </CardContent>
            </Card>
          </div>

          <Card className="overflow-hidden">
            <CardHeader>
              <CardTitle>Files</CardTitle>
              <CardDescription>SHA-256 is the checksum the sender declared for each file. The receiver verifies it before marking a file complete.</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              {transfer.data.files.length === 0 ? (
                <p className="px-6 py-8 text-sm text-[#34271F]/80">This transfer has no files.</p>
              ) : (
                <ul className="divide-y divide-[#D8C2A4]/60">
                  {transfer.data.files.map((file) => (
                    <li key={file.id} className="flex flex-col gap-3 px-6 py-5">
                      <div className="flex flex-wrap items-baseline justify-between gap-3">
                        <p className="font-medium text-[#211914] break-all">{file.name}</p>
                        <span className="text-xs uppercase tracking-[0.14em] text-[#34271F]/75">{file.status}</span>
                      </div>
                      <p className="text-xs text-[#34271F]/80">
                        {file.mimeType} · {formatBytes(file.bytesReceived)} of {formatBytes(file.sizeBytes)}
                      </p>
                      <ProgressBar percent={transferPercent(file.bytesReceived, file.sizeBytes)} label={`${file.name} progress`} />
                      <p className="text-xs text-[#34271F]/75">
                        SHA-256{' '}
                        <code className="mt-1 block break-all rounded-lg bg-[#EFE7DC] px-3 py-2 font-mono text-[11px] text-[#211914]">{file.sha256}</code>
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
