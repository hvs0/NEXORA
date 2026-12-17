import type { DataSource, TelemetryReading } from '@nexora/shared-types';
import { AdapterConnectResult, AdapterDeviceRef, AdapterUnavailableError, DeviceAdapter } from './device-adapter.interface';

/**
 * Adapter for a data source whose credentials or access are not configured.
 * Every operation fails with an explanation. Nothing is faked.
 */
export abstract class UnavailableAdapter implements DeviceAdapter {
  abstract readonly dataSource: DataSource;
  abstract readonly label: string;
  protected abstract readonly reason: string;

  isAvailable(): boolean {
    return false;
  }

  unavailableReason(): string {
    return this.reason;
  }

  async connect(_device: AdapterDeviceRef, _now: Date): Promise<AdapterConnectResult> {
    throw new AdapterUnavailableError(this.dataSource, this.reason);
  }

  async disconnect(_device: AdapterDeviceRef): Promise<void> {
    throw new AdapterUnavailableError(this.dataSource, this.reason);
  }

  async fetchReadings(_device: AdapterDeviceRef, _fromMs: number, _toMs: number): Promise<TelemetryReading[]> {
    throw new AdapterUnavailableError(this.dataSource, this.reason);
  }

  async batteryAt(_device: AdapterDeviceRef, _now: Date): Promise<number | null> {
    throw new AdapterUnavailableError(this.dataSource, this.reason);
  }
}

export class LiveHardwareServerAdapter extends UnavailableAdapter {
  readonly dataSource = 'LIVE_HARDWARE' as const;
  readonly label = 'Live hardware (server side)';
  protected readonly reason =
    'Server-side live hardware is not available. Browsers reach Bluetooth devices through Web Bluetooth on the client, and the backend cannot talk to them directly.';
}

export class VendorSdkAdapter extends UnavailableAdapter {
  readonly dataSource = 'OFFICIAL_INTEGRATION' as const;
  readonly label = 'Vendor SDK';
  protected readonly reason =
    'No vendor SDK is configured. Vendor integrations need a partner agreement and credentials, which NEXORA does not have.';
}

export class OfficialApiAdapter extends UnavailableAdapter {
  readonly dataSource = 'OFFICIAL_INTEGRATION' as const;
  readonly label = 'Official manufacturer API';
  protected readonly reason =
    'No official manufacturer API is configured. Noise and other manufacturers do not publish a public device-data API for third-party apps.';
}
