'use client';

import { useState } from 'react';
import { PageHeader } from '@/components/site/page-header';
import { EmptyState } from '@/components/site/empty-state';
import { Pagination } from '@/components/site/pagination';
import { QueryError } from '@/components/site/query-error';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useMarkAllNotificationsRead, useMarkNotificationRead, useNotifications } from '@/lib/api/hooks';
import { formatRelative } from '@/lib/format';

const LIMIT = 20;

const TYPE_LABELS: Record<string, string> = {
  CONNECTION: 'Connection',
  LOW_BATTERY: 'Low battery',
  SYNC_FAILURE: 'Sync failure',
  STATUS_CHANGE: 'Status change',
  SYSTEM: 'System',
};

export default function NotificationsPage() {
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const notifications = useNotifications(page, LIMIT, unreadOnly);
  const markRead = useMarkNotificationRead();
  const markAll = useMarkAllNotificationsRead();

  return (
    <div className="flex flex-col gap-10">
      <PageHeader
        eyebrow="Notifications"
        title="Notifications"
        description="Messages the API creates when a device or client changes state. Nothing here is mirrored from your phone."
        actions={
          <>
            <Button variant="secondary" size="sm" aria-pressed={unreadOnly} onClick={() => { setUnreadOnly((v) => !v); setPage(1); }}>
              {unreadOnly ? 'Showing unread' : 'Show unread only'}
            </Button>
            <Button size="sm" onClick={() => markAll.mutate()} disabled={markAll.isPending}>
              Mark all as read
            </Button>
          </>
        }
      />

      {notifications.isPending ? (
        <Skeleton className="h-64 w-full" />
      ) : notifications.isError ? (
        <QueryError error={notifications.error} onRetry={() => void notifications.refetch()} title="Could not load notifications" />
      ) : notifications.data.items.length === 0 ? (
        <EmptyState title={unreadOnly ? 'No unread notifications' : 'No notifications yet'}>
          The API has not created any notifications for this account.
        </EmptyState>
      ) : (
        <Card className="divide-y divide-[#D8C2A4]/60">
          {notifications.data.items.map((item) => {
            const unread = item.readAt === null;
            return (
              <article key={item.id} className="flex flex-col gap-3 p-6 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex flex-col gap-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    {unread ? <span className="h-2 w-2 rounded-full bg-[#987552]" aria-label="Unread" /> : null}
                    <h3 className={`font-serif text-lg ${unread ? 'text-[#211914]' : 'text-[#34271F]/80'}`}>{item.title}</h3>
                    <Badge tone="outline">{TYPE_LABELS[item.type] ?? item.type}</Badge>
                  </div>
                  <p className="text-sm leading-relaxed text-[#34271F]/85">{item.message}</p>
                  <p className="text-xs text-[#34271F]/70">{formatRelative(item.createdAt)}</p>
                </div>
                {unread ? (
                  <Button variant="secondary" size="sm" onClick={() => markRead.mutate(item.id)} disabled={markRead.isPending}>
                    Mark read
                  </Button>
                ) : null}
              </article>
            );
          })}
        </Card>
      )}

      {markRead.isError ? <QueryError error={markRead.error} title="Could not update that notification" /> : null}
      {markAll.isError ? <QueryError error={markAll.error} title="Could not mark all as read" /> : null}

      {notifications.data && notifications.data.total > 0 ? (
        <Pagination
          page={notifications.data.page}
          limit={notifications.data.limit}
          total={notifications.data.total}
          onPageChange={setPage}
          disabled={notifications.isFetching}
        />
      ) : null}
    </div>
  );
}
