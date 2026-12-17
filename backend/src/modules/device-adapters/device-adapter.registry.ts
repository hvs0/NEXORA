import { Injectable } from '@nestjs/common';
import type { DataSource } from '@nexora/shared-types';
import { DeviceAdapter } from './device-adapter.interface';
import { SimulatedDeviceAdapter } from './simulated-device.adapter';
import { LiveHardwareServerAdapter, OfficialApiAdapter, VendorSdkAdapter } from './unavailable-adapters';

@Injectable()
export class DeviceAdapterRegistry {
  private readonly adapters: DeviceAdapter[];

  constructor(simulated: SimulatedDeviceAdapter) {
    this.adapters = [simulated, new LiveHardwareServerAdapter(), new OfficialApiAdapter(), new VendorSdkAdapter()];
  }

  get(dataSource: DataSource): DeviceAdapter {
    const adapter = this.adapters.find((candidate) => candidate.dataSource === dataSource);
    if (!adapter) {
      throw new Error(`No adapter registered for data source ${dataSource}`);
    }
    return adapter;
  }

  list(): DeviceAdapter[] {
    return [...this.adapters];
  }
}
