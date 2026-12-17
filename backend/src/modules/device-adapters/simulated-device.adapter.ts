import { Injectable } from '@nestjs/common';
import type { TelemetryReading } from '@nexora/shared-types';
import { AdapterConnectResult, AdapterDeviceRef, DeviceAdapter } from './device-adapter.interface';
import { batterySnapshot, generateReadings, hashSeed } from './simulation/simulation-engine';

const FIRMWARE_BUILDS = ['2.4.1', '2.4.3', '3.0.0-sim', '3.1.2-sim'];

@Injectable()
export class SimulatedDeviceAdapter implements DeviceAdapter {
  readonly dataSource = 'SIMULATED' as const;
  readonly label = 'Deterministic simulation engine';

  isAvailable(): boolean {
    return true;
  }

  unavailableReason(): string | null {
    return null;
  }

  async connect(device: AdapterDeviceRef, now: Date): Promise<AdapterConnectResult> {
    const seed = hashSeed(`${device.model.key}:${device.serialNumber}`);
    return {
      firmwareVersion: FIRMWARE_BUILDS[seed % FIRMWARE_BUILDS.length],
      batteryLevel: this.batteryOf(device, now),
    };
  }

  async disconnect(): Promise<void> {
    return;
  }

  async fetchReadings(device: AdapterDeviceRef, fromMs: number, toMs: number): Promise<TelemetryReading[]> {
    return generateReadings(device.model, device.serialNumber, fromMs, toMs);
  }

  async batteryAt(device: AdapterDeviceRef, now: Date): Promise<number | null> {
    return this.batteryOf(device, now);
  }

  private batteryOf(device: AdapterDeviceRef, now: Date): number | null {
    const snapshot = batterySnapshot(device.model, device.serialNumber, now.getTime());
    const primary = snapshot.BATTERY_PERCENT ?? snapshot.CASE_BATTERY ?? snapshot.LEFT_EARBUD_BATTERY ?? null;
    return primary ?? null;
  }
}
