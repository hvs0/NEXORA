'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authorizedRequest } from '@/lib/session/client';
import { buildQuery } from '@/lib/format';
import type {
  DeviceDto,
  DeviceModelInfo,
  HistoryBucket,
  LatestTelemetry,
  MetricType,
  NotificationDto,
  PairedClient,
  PairingToken,
  Paginated,
  PublicUser,
  TransferSessionDto,
} from './types';

/** Query keys are centralised so mutations can invalidate precisely. */
export const queryKeys = {
  me: ['auth', 'me'] as const,
  clients: ['clients'] as const,
  transfers: (page: number, limit: number) => ['transfers', page, limit] as const,
  transfer: (id: string) => ['transfers', 'detail', id] as const,
  devices: (page: number, limit: number) => ['devices', page, limit] as const,
  latest: (id: string) => ['devices', id, 'latest'] as const,
  history: (id: string, metric: MetricType) => ['devices', id, 'history', metric] as const,
  notifications: (page: number, limit: number, unread: boolean) => ['notifications', page, limit, unread] as const,
};

const ACTIVE_SESSION_QUERY = { retry: false } as const;

export function useCurrentUser() {
  return useQuery({
    queryKey: queryKeys.me,
    queryFn: ({ signal }) => authorizedRequest<PublicUser>('/auth/me', { signal }),
    ...ACTIVE_SESSION_QUERY,
  });
}

export function useClients() {
  return useQuery({
    queryKey: queryKeys.clients,
    queryFn: ({ signal }) => authorizedRequest<PairedClient[]>('/clients', { signal }),
    refetchInterval: 60_000,
  });
}

export function useRevokeClient() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => authorizedRequest<PairedClient>(`/clients/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.clients }),
  });
}

export function useCreatePairingToken() {
  return useMutation({
    mutationFn: () => authorizedRequest<PairingToken>('/pairing/tokens', { method: 'POST' }),
  });
}

export function useTransfers(page: number, limit: number) {
  return useQuery({
    queryKey: queryKeys.transfers(page, limit),
    queryFn: ({ signal }) =>
      authorizedRequest<Paginated<TransferSessionDto>>(`/me/transfers${buildQuery({ page, limit })}`, { signal }),
    placeholderData: keepPreviousData,
  });
}

export function useTransfer(id: string) {
  return useQuery({
    queryKey: queryKeys.transfer(id),
    queryFn: ({ signal }) => authorizedRequest<TransferSessionDto>(`/me/transfers/${encodeURIComponent(id)}`, { signal }),
    enabled: id.length > 0,
  });
}

export function useDevices(page: number, limit: number) {
  return useQuery({
    queryKey: queryKeys.devices(page, limit),
    queryFn: ({ signal }) => authorizedRequest<Paginated<DeviceDto>>(`/devices${buildQuery({ page, limit })}`, { signal }),
    placeholderData: keepPreviousData,
  });
}

export function useLatestTelemetry(deviceId: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.latest(deviceId),
    queryFn: ({ signal }) =>
      authorizedRequest<LatestTelemetry>(`/devices/${encodeURIComponent(deviceId)}/telemetry/latest`, { signal }),
    enabled,
  });
}

export function useTelemetryHistory(deviceId: string, metric: MetricType, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.history(deviceId, metric),
    queryFn: ({ signal }) =>
      authorizedRequest<HistoryBucket[]>(
        `/devices/${encodeURIComponent(deviceId)}/telemetry/history${buildQuery({ metric, bucket: 'hour' })}`,
        { signal },
      ),
    enabled,
  });
}

export function useNotifications(page: number, limit: number, unreadOnly: boolean) {
  return useQuery({
    queryKey: queryKeys.notifications(page, limit, unreadOnly),
    queryFn: ({ signal }) =>
      authorizedRequest<Paginated<NotificationDto>>(
        `/notifications${buildQuery({ page, limit, unread: unreadOnly ? true : undefined })}`,
        { signal },
      ),
    placeholderData: keepPreviousData,
  });
}

export function useMarkNotificationRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      authorizedRequest<NotificationDto>(`/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });
}

export function useMarkAllNotificationsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => authorizedRequest<{ updated: number }>('/notifications/read-all', { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });
}

export function useDeviceDiscovery() {
  return useQuery({
    queryKey: ['devices', 'discovery'] as const,
    queryFn: ({ signal }) => authorizedRequest<DeviceModelInfo[]>('/devices/discovery', { signal }),
    staleTime: 5 * 60_000,
  });
}

export function useCreateDevice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { modelKey: string; serialNumber: string; displayName?: string }) =>
      authorizedRequest<DeviceDto>('/devices', { method: 'POST', body: input }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['devices'] }),
  });
}

/** Asks the API to run a sync for a device. For simulated devices the backend generates simulated readings. */
export function useSyncDevice(deviceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => authorizedRequest<unknown>(`/devices/${encodeURIComponent(deviceId)}/sync`, { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['devices', deviceId] }),
  });
}
