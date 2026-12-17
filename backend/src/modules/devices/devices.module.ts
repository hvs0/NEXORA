import { Module } from '@nestjs/common';
import { DeviceAdaptersModule } from '../device-adapters/device-adapters.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { TelemetryModule } from '../telemetry/telemetry.module';
import { DevicesController } from './devices.controller';
import { DevicesService } from './devices.service';

@Module({
  imports: [DeviceAdaptersModule, NotificationsModule, TelemetryModule],
  controllers: [DevicesController],
  providers: [DevicesService],
  exports: [DevicesService],
})
export class DevicesModule {}
