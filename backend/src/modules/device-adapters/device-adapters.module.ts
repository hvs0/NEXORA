import { Module } from '@nestjs/common';
import { DeviceAdapterRegistry } from './device-adapter.registry';
import { SimulatedDeviceAdapter } from './simulated-device.adapter';

@Module({
  providers: [SimulatedDeviceAdapter, DeviceAdapterRegistry],
  exports: [DeviceAdapterRegistry],
})
export class DeviceAdaptersModule {}
