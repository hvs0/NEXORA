import { BadGatewayException, ConflictException, Injectable, Logger, UnprocessableEntityException } from '@nestjs/common';
import { Device, Prisma } from '@prisma/client';
import {
  DeviceCapability,
  DeviceDto,
  DeviceModelDto,
  Paginated,
  REALTIME_EVENTS,
  MetricType,
} from '@nexora/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { DeviceAdapterRegistry } from '../device-adapters/device-adapter.registry';
import { AdapterUnavailableError, DeviceAdapter } from '../device-adapters/device-adapter.interface';
import { TelemetryService } from '../telemetry/telemetry.service';
import { pageRange } from '../../common/dto/pagination.dto';
import { DEVICE_CATALOG, DeviceModelDefinition, findModel } from './device-catalog';
import { requireOwnedDevice } from './device-ownership';
import { CreateDeviceDto, ListDevicesQueryDto, UpdateDeviceDto } from './dto/devices.dto';

const INITIAL_SYNC_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const COMPARE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export function toDeviceDto(device: Device): DeviceDto {
  return {
    id: device.id,
    brand: device.brand,
    model: device.model,
    category: device.category,
    displayName: device.displayName,
    serialNumber: device.serialNumber,
    connectionState: device.connectionState,
    dataSource: device.dataSource,
    firmwareVersion: device.firmwareVersion,
    batteryLevel: device.batteryLevel,
    lastSyncAt: device.lastSyncAt?.toISOString() ?? null,
    connectedAt: device.connectedAt?.toISOString() ?? null,
    createdAt: device.createdAt.toISOString(),
  };
}

@Injectable()
export class DevicesService {
  private readonly logger = new Logger(DevicesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly adapters: DeviceAdapterRegistry,
    private readonly telemetry: TelemetryService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditLogsService,
  ) {}

  discovery(): Array<DeviceModelDto & { adapterAvailable: boolean; adapterLabel: string; adapterReason: string | null }> {
    return DEVICE_CATALOG.map((model) => {
      const adapter = this.adapters.get(model.dataSource);
      return {
        ...model,
        adapterAvailable: adapter.isAvailable(),
        adapterLabel: adapter.label,
        adapterReason: adapter.unavailableReason(),
      };
    });
  }

  async list(userId: string, query: ListDevicesQueryDto): Promise<Paginated<DeviceDto>> {
    const where: Prisma.DeviceWhereInput = {
      userId,
      ...(query.category ? { category: query.category } : {}),
      ...(query.connectionState ? { connectionState: query.connectionState } : {}),
      ...(query.q ? { displayName: { contains: query.q, mode: 'insensitive' } } : {}),
    };
    const orderBy: Prisma.DeviceOrderByWithRelationInput = { [query.sort]: query.order };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.device.findMany({ where, orderBy, ...pageRange(query) }),
      this.prisma.device.count({ where }),
    ]);
    return { items: items.map(toDeviceDto), total, page: query.page, limit: query.limit };
  }

  async create(userId: string, dto: CreateDeviceDto): Promise<DeviceDto> {
    const model = this.requireModel(dto.modelKey);
    const adapter = this.adapters.get(model.dataSource);
    if (!adapter.isAvailable()) {
      throw new UnprocessableEntityException(adapter.unavailableReason() ?? 'Adapter unavailable');
    }
    const serialNumber = dto.serialNumber.toUpperCase();
    const duplicate = await this.prisma.device.findUnique({
      where: { userId_serialNumber: { userId, serialNumber } },
    });
    if (duplicate) {
      throw new ConflictException('A device with this serial number is already registered');
    }
    const device = await this.prisma.device.create({
      data: {
        userId,
        modelKey: model.key,
        brand: model.brand,
        model: model.model,
        category: model.category,
        dataSource: model.dataSource,
        displayName: dto.displayName?.trim() || `${model.brand} ${model.model}`,
        serialNumber,
      },
    });
    await this.audit.record({ userId, action: 'DEVICE_REGISTERED', entityType: 'device', entityId: device.id, metadata: { modelKey: model.key } });
    return toDeviceDto(device);
  }

  async get(userId: string, id: string): Promise<DeviceDto> {
    return toDeviceDto(await requireOwnedDevice(this.prisma, userId, id));
  }

  async update(userId: string, id: string, dto: UpdateDeviceDto): Promise<DeviceDto> {
    await requireOwnedDevice(this.prisma, userId, id);
    const updated = await this.prisma.device.update({
      where: { id },
      data: { ...(dto.displayName ? { displayName: dto.displayName.trim() } : {}) },
    });
    return toDeviceDto(updated);
  }

  async remove(userId: string, id: string): Promise<void> {
    const device = await requireOwnedDevice(this.prisma, userId, id);
    if (device.connectionState === 'CONNECTED') {
      await this.adapters.get(device.dataSource).disconnect(this.refOf(device));
    }
    await this.prisma.device.delete({ where: { id } });
    await this.audit.record({ userId, action: 'DEVICE_REMOVED', entityType: 'device', entityId: id });
    this.realtime.emitToUser(userId, REALTIME_EVENTS.deviceDisconnected, { deviceId: id, removed: true });
  }

  async status(userId: string, id: string) {
    const device = await requireOwnedDevice(this.prisma, userId, id);
    const lastLog = await this.prisma.deviceSyncLog.findFirst({
      where: { deviceId: id },
      orderBy: { startedAt: 'desc' },
    });
    return {
      ...toDeviceDto(device),
      lastSyncStatus: lastLog?.status ?? null,
      lastSyncError: lastLog?.errorMessage ?? null,
    };
  }

  async capabilities(userId: string, id: string): Promise<{ dataSource: string; metrics: MetricType[]; operations: DeviceCapability[] }> {
    const device = await requireOwnedDevice(this.prisma, userId, id);
    const model = this.requireModel(device.modelKey);
    const adapter = this.adapters.get(device.dataSource);
    const adapterReason = adapter.unavailableReason() ?? undefined;
    const available = adapter.isAvailable();
    const hasBattery = model.metrics.some((metric) => metric.includes('BATTERY'));
    const operations: DeviceCapability[] = [
      { operation: 'discover', supported: available, reason: adapterReason },
      { operation: 'connect', supported: available, reason: adapterReason },
      { operation: 'disconnect', supported: available, reason: adapterReason },
      { operation: 'getDeviceInfo', supported: true },
      { operation: 'getBattery', supported: hasBattery, reason: hasBattery ? undefined : 'No battery metric for this model' },
      { operation: 'subscribeToMetrics', supported: available, reason: adapterReason },
      { operation: 'sync', supported: available, reason: adapterReason },
      {
        operation: 'executeCommand',
        supported: false,
        reason: 'Audio and device commands are not implemented in the backend yet',
      },
    ];
    return { dataSource: device.dataSource, metrics: model.metrics, operations };
  }

  async connect(userId: string, id: string): Promise<DeviceDto> {
    const device = await requireOwnedDevice(this.prisma, userId, id);
    if (device.connectionState === 'CONNECTED') {
      throw new ConflictException('Device is already connected');
    }
    const model = this.requireModel(device.modelKey);
    const adapter = this.adapters.get(device.dataSource);
    const result = await this.runAdapter(adapter, () => adapter.connect({ serialNumber: device.serialNumber, model }, new Date()));
    const connected = await this.prisma.device.update({
      where: { id },
      data: {
        connectionState: 'CONNECTED',
        connectedAt: new Date(),
        firmwareVersion: result.firmwareVersion,
        batteryLevel: result.batteryLevel ?? device.batteryLevel,
      },
    });
    this.realtime.emitToUser(userId, REALTIME_EVENTS.deviceConnected, toDeviceDto(connected));
    await this.notifications.create(userId, 'CONNECTION', `${connected.displayName} connected`, 'Connection established. Syncing data.');
    await this.audit.record({ userId, action: 'DEVICE_CONNECTED', entityType: 'device', entityId: id });
    await this.sync(userId, id);
    return this.get(userId, id);
  }

  async disconnect(userId: string, id: string): Promise<DeviceDto> {
    const device = await requireOwnedDevice(this.prisma, userId, id);
    if (device.connectionState !== 'CONNECTED') {
      throw new ConflictException('Device is not connected');
    }
    const adapter = this.adapters.get(device.dataSource);
    await this.runAdapter(adapter, () => adapter.disconnect(this.refOf(device)));
    const disconnected = await this.prisma.device.update({
      where: { id },
      data: { connectionState: 'DISCONNECTED' },
    });
    this.realtime.emitToUser(userId, REALTIME_EVENTS.deviceDisconnected, toDeviceDto(disconnected));
    await this.notifications.create(userId, 'STATUS_CHANGE', `${disconnected.displayName} disconnected`, 'The device is no longer connected.');
    await this.audit.record({ userId, action: 'DEVICE_DISCONNECTED', entityType: 'device', entityId: id });
    return toDeviceDto(disconnected);
  }

  /** Pulls data since the last successful sync. Sync windows overlap by design; duplicates are skipped. */
  async sync(userId: string, id: string) {
    const device = await requireOwnedDevice(this.prisma, userId, id);
    if (device.connectionState !== 'CONNECTED') {
      throw new ConflictException('Connect the device before syncing');
    }
    const model = this.requireModel(device.modelKey);
    const adapter = this.adapters.get(device.dataSource);
    const now = Date.now();
    const fromMs = device.lastSyncAt ? device.lastSyncAt.getTime() : now - INITIAL_SYNC_WINDOW_MS;
    const log = await this.prisma.deviceSyncLog.create({ data: { deviceId: id, status: 'RUNNING' } });
    this.realtime.emitToUser(userId, REALTIME_EVENTS.deviceSyncStarted, { deviceId: id, syncLogId: log.id });

    try {
      const readings = await adapter.fetchReadings({ serialNumber: device.serialNumber, model }, fromMs, now);
      const result = await this.telemetry.ingestValidated(device, model, readings);
      await this.prisma.device.update({ where: { id }, data: { lastSyncAt: new Date(now) } });
      await this.prisma.deviceSyncLog.update({
        where: { id: log.id },
        data: { status: 'SUCCESS', recordsIngested: result.accepted, completedAt: new Date() },
      });
      this.realtime.emitToUser(userId, REALTIME_EVENTS.deviceSyncCompleted, { deviceId: id, status: 'SUCCESS', ...result });
      return { status: 'SUCCESS' as const, ...result };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown sync error';
      await this.prisma.deviceSyncLog.update({
        where: { id: log.id },
        data: { status: 'FAILED', errorMessage: message.slice(0, 255), completedAt: new Date() },
      });
      await this.notifications.create(userId, 'SYNC_FAILURE', `${device.displayName} sync failed`, 'The last sync did not finish. Try again.');
      this.realtime.emitToUser(userId, REALTIME_EVENTS.deviceSyncCompleted, { deviceId: id, status: 'FAILED' });
      throw new BadGatewayException(message);
    }
  }

  /** Published specs come from the catalog; measured values come from stored telemetry. They are never mixed. */
  async compare(userId: string, ids: string[]) {
    const devices = await Promise.all(ids.map((id) => requireOwnedDevice(this.prisma, userId, id)));
    const since = new Date(Date.now() - COMPARE_WINDOW_MS);
    return Promise.all(
      devices.map(async (device) => {
        const model = this.requireModel(device.modelKey);
        const [heart, steps] = await Promise.all([
          this.prisma.deviceTelemetry.aggregate({
            where: { deviceId: device.id, metric: 'HEART_RATE', recordedAt: { gte: since } },
            _avg: { value: true },
          }),
          this.prisma.deviceTelemetry.aggregate({
            where: { deviceId: device.id, metric: 'STEPS', recordedAt: { gte: since } },
            _sum: { value: true },
          }),
        ]);
        return {
          device: toDeviceDto(device),
          publishedSpecs: model.publishedSpecs,
          measured: {
            windowDays: 7,
            averageHeartRate: heart._avg.value === null ? null : Math.round(heart._avg.value),
            averageDailySteps: steps._sum.value === null ? null : Math.round(steps._sum.value / 7),
            batteryLevel: device.batteryLevel,
            lastSyncAt: device.lastSyncAt?.toISOString() ?? null,
          },
        };
      }),
    );
  }

  private requireModel(key: string): DeviceModelDefinition {
    const model = findModel(key);
    if (!model) {
      throw new UnprocessableEntityException(`Unknown device model ${key}`);
    }
    return model;
  }

  private refOf(device: Device) {
    return { serialNumber: device.serialNumber, model: this.requireModel(device.modelKey) };
  }

  private async runAdapter<T>(adapter: DeviceAdapter, operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof AdapterUnavailableError) {
        throw new UnprocessableEntityException(error.message);
      }
      this.logger.error(`Adapter ${adapter.label} failed`, error instanceof Error ? error.stack : String(error));
      throw new BadGatewayException('The device adapter failed. Try again.');
    }
  }
}
