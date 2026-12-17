'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { PageHeader } from '@/components/site/page-header';
import { EmptyState } from '@/components/site/empty-state';
import { QueryError } from '@/components/site/query-error';
import { SimulatedBadge } from '@/components/site/simulated-badge';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  useCreateDevice,
  useDeviceDiscovery,
  useDevices,
  useLatestTelemetry,
  useSyncDevice,
  useTelemetryHistory,
} from '@/lib/api/hooks';
import type { DeviceDto, MetricType } from '@/lib/api/types';
import { deviceCategoryLabel, formatDateTime, formatRelative, metricLabel } from '@/lib/format';

const METRIC_OPTIONS: MetricType[] = ['HEART_RATE', 'STEPS', 'SPO2', 'CALORIES', 'SLEEP_MINUTES', 'BATTERY_PERCENT'];

export default function WearablesPage() {
  const devices = useDevices(1, 50);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = devices.data?.items.find((device) => device.id === selectedId) ?? devices.data?.items[0] ?? null;

  return (
    <div className="flex flex-col gap-10">
      <PageHeader
        eyebrow="Wearables"
        title="Wearables and telemetry"
        description="Registered wearable profiles and their readings. The backend currently provides simulated telemetry only, and every reading here says so."
      />

      <Alert title="Simulated data, not measured from your hardware.">
        Readings come from NEXORA&apos;s deterministic simulation engine. Live hardware adapters are not available yet, so
        these values do not describe any real body or device.
      </Alert>

      {devices.isPending ? (
        <Skeleton className="h-64 w-full" />
      ) : devices.isError ? (
        <QueryError error={devices.error} onRetry={() => void devices.refetch()} title="Could not load wearables" />
      ) : devices.data.items.length === 0 ? (
        <EmptyState title="No wearable profiles yet">Add a simulated profile below to see how telemetry is displayed.</EmptyState>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1fr_1.4fr]">
          <ul className="flex flex-col gap-3" aria-label="Registered wearables">
            {devices.data.items.map((device) => (
              <li key={device.id}>
                <button
                  type="button"
                  onClick={() => setSelectedId(device.id)}
                  aria-pressed={selected?.id === device.id}
                  className={`w-full rounded-2xl border p-5 text-left transition-colors ${
                    selected?.id === device.id ? 'border-[#987552] bg-[#FFFEFC]' : 'border-[#D8C2A4]/70 bg-[#FFFEFC] hover:border-[#B5A18C]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-[#211914]">{device.displayName}</span>
                    {device.dataSource === 'SIMULATED' ? <SimulatedBadge /> : <Badge tone="outline">Live</Badge>}
                  </div>
                  <p className="mt-1 text-xs text-[#34271F]/75">
                    {deviceCategoryLabel(device.category)} · {device.model} · {device.connectionState === 'CONNECTED' ? 'Connected' : 'Disconnected'}
                  </p>
                </button>
              </li>
            ))}
          </ul>

          {selected ? <DeviceTelemetry device={selected} /> : null}
        </div>
      )}

      <AddSimulatedDevice />
    </div>
  );
}

function DeviceTelemetry({ device }: { device: DeviceDto }) {
  const [metric, setMetric] = useState<MetricType>('HEART_RATE');
  const latest = useLatestTelemetry(device.id, true);
  const history = useTelemetryHistory(device.id, metric, true);
  const sync = useSyncDevice(device.id);

  const chartData = useMemo(
    () =>
      (history.data ?? []).map((bucket) => ({
        time: new Date(bucket.bucket).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }),
        avg: Number(bucket.avg.toFixed(2)),
      })),
    [history.data],
  );

  const latestEntries = Object.entries(latest.data ?? {}).filter(([, reading]) => reading !== null && reading !== undefined);

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-3">
          <CardTitle>{device.displayName}</CardTitle>
          {device.dataSource === 'SIMULATED' ? <SimulatedBadge label="Simulated telemetry" /> : null}
        </div>
        <CardDescription>
          Last sync: {device.lastSyncAt ? formatRelative(device.lastSyncAt) : 'never'}. Serial {device.serialNumber}.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-8">
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="secondary" size="sm" onClick={() => sync.mutate()} disabled={sync.isPending}>
            {sync.isPending ? 'Requesting…' : 'Request simulated sync'}
          </Button>
          {sync.isError ? <span role="alert" className="text-sm text-[#211914]">{sync.error.message}</span> : null}
        </div>

        <section aria-labelledby="latest-readings" className="flex flex-col gap-3">
          <h3 id="latest-readings" className="font-serif text-lg text-[#211914]">Latest simulated readings</h3>
          {latest.isPending ? (
            <Skeleton className="h-24 w-full" />
          ) : latest.isError ? (
            <QueryError error={latest.error} onRetry={() => void latest.refetch()} title="Could not load readings" />
          ) : latestEntries.length === 0 ? (
            <p className="text-sm text-[#34271F]/80">No simulated readings yet. Request a simulated sync to generate some.</p>
          ) : (
            <dl className="grid grid-cols-2 gap-4 md:grid-cols-3">
              {latestEntries.map(([key, reading]) => (
                <div key={key} className="rounded-xl bg-[#EFE7DC]/70 p-4">
                  <dt className="text-xs text-[#34271F]/75">{metricLabel(key)}</dt>
                  <dd className="mt-1 font-serif text-2xl tabular-nums text-[#211914]">{reading ? reading.value : '—'}</dd>
                  <dd className="text-[11px] text-[#34271F]/70">{reading ? formatDateTime(reading.recordedAt) : ''}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>

        <section aria-labelledby="history" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h3 id="history" className="font-serif text-lg text-[#211914]">Hourly average (simulated)</h3>
            <div className="flex flex-col gap-1">
              <Label htmlFor="metric">Metric</Label>
              <select
                id="metric"
                value={metric}
                onChange={(event) => setMetric(event.target.value as MetricType)}
                className="h-10 rounded-xl border border-[#B5A18C] bg-[#FFFEFC] px-3 text-sm text-[#211914]"
              >
                {METRIC_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {metricLabel(option)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {history.isPending ? (
            <Skeleton className="h-64 w-full" />
          ) : history.isError ? (
            <QueryError error={history.error} onRetry={() => void history.refetch()} title="Could not load history" />
          ) : chartData.length === 0 ? (
            <p className="text-sm text-[#34271F]/80">
              This device has no simulated readings for {metricLabel(metric)} yet, or it does not report that metric.
            </p>
          ) : (
            <div className="h-64 w-full" role="img" aria-label={`Line chart of simulated hourly average ${metricLabel(metric)}`}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData} margin={{ top: 8, right: 16, bottom: 8, left: 0 }}>
                  <CartesianGrid stroke="#D8C2A4" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="time" tick={{ fill: '#34271F', fontSize: 11 }} stroke="#B5A18C" />
                  <YAxis tick={{ fill: '#34271F', fontSize: 11 }} stroke="#B5A18C" width={44} />
                  <Tooltip contentStyle={{ borderRadius: 12, borderColor: '#D8C2A4', background: '#FFFEFC' }} />
                  <Line type="monotone" dataKey="avg" name="Simulated average" stroke="#987552" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>
      </CardContent>
    </Card>
  );
}

function AddSimulatedDevice() {
  const discovery = useDeviceDiscovery();
  const create = useCreateDevice();
  const available = (discovery.data ?? []).filter((model) => model.adapterAvailable);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const modelKey = String(form.get('modelKey') ?? '');
    const serialNumber = String(form.get('serialNumber') ?? '').trim();
    const displayName = String(form.get('displayName') ?? '').trim();
    if (!/^[A-Za-z0-9-]{6,64}$/.test(serialNumber)) {
      setError('Serial number must be 6–64 letters, digits or hyphens.');
      return;
    }
    setError(null);
    try {
      await create.mutateAsync({ modelKey, serialNumber, displayName: displayName || undefined });
      event.currentTarget.reset();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not add this profile.');
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Add a simulated wearable profile</CardTitle>
        <CardDescription>Only profiles whose adapter is available can be added. Each one produces simulated telemetry, never hardware data.</CardDescription>
      </CardHeader>
      <CardContent>
        {discovery.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : discovery.isError ? (
          <QueryError error={discovery.error} onRetry={() => void discovery.refetch()} title="Could not load the device catalogue" />
        ) : available.length === 0 ? (
          <p className="text-sm text-[#34271F]/80">No device profile is available from the API right now.</p>
        ) : (
          <form onSubmit={onSubmit} className="grid gap-5 md:grid-cols-3" noValidate>
            <div className="flex flex-col gap-2">
              <Label htmlFor="modelKey">Profile</Label>
              <select id="modelKey" name="modelKey" required defaultValue={available[0]?.key} className="h-11 rounded-xl border border-[#B5A18C] bg-[#FFFEFC] px-3 text-sm text-[#211914]">
                {available.map((model) => (
                  <option key={model.key} value={model.key}>
                    {model.model}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="serialNumber">Serial number</Label>
              <Input id="serialNumber" name="serialNumber" placeholder="SIM-000123" required aria-invalid={error !== null} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="displayName">Display name (optional)</Label>
              <Input id="displayName" name="displayName" placeholder="Desk watch" />
            </div>
            <div className="md:col-span-3 flex flex-col gap-3">
              {error ? <p role="alert" className="text-sm text-[#211914]">{error}</p> : null}
              {create.isError && !error ? <QueryError error={create.error} title="Could not add this profile" /> : null}
              <div>
                <Button type="submit" disabled={create.isPending}>
                  {create.isPending ? 'Adding…' : 'Add simulated profile'}
                </Button>
              </div>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
