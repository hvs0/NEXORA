import type { DataSource, TelemetryReading } from '@nexora/shared-types';
import type { DeviceModelDefinition } from '../devices/device-catalog';

export interface AdapterDeviceRef {
  serialNumber: string;
  model: DeviceModelDefinition;
}

export interface AdapterConnectResult {
  firmwareVersion: string;
  batteryLevel: number | null;
}

/**
 * Contract every data source implements. Operations an adapter cannot perform must report
 * `isAvailable() === false` with a reason, so the UI can explain instead of pretending.
 */
export interface DeviceAdapter {
  readonly dataSource: DataSource;
  readonly label: string;
  isAvailable(): boolean;
  unavailableReason(): string | null;
  connect(device: AdapterDeviceRef, now: Date): Promise<AdapterConnectResult>;
  disconnect(device: AdapterDeviceRef): Promise<void>;
  fetchReadings(device: AdapterDeviceRef, fromMs: number, toMs: number): Promise<TelemetryReading[]>;
  batteryAt(device: AdapterDeviceRef, now: Date): Promise<number | null>;
}

export class AdapterUnavailableError extends Error {
  constructor(readonly dataSource: DataSource, reason: string) {
    super(reason);
    this.name = 'AdapterUnavailableError';
  }
}
