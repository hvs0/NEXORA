import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Device, Prisma } from '@prisma/client';
import { REALTIME_EVENTS, TelemetryIngestResult, TelemetryReading, MetricType } from '@nexora/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { NotificationsService } from '../notifications/notifications.service';
import { findModel, DeviceModelDefinition } from '../devices/device-catalog';
import { requireOwnedDevice } from '../devices/device-ownership';
import { pageRange } from '../../common/dto/pagination.dto';
import { TelemetryQueryDto } from './dto/telemetry.dto';

const CHUNK_SIZE = 2000;
const LOW_BATTERY_THRESHOLD = 20;

/** Physically plausible bounds. Readings outside these ranges are rejected, not stored. */
export const METRIC_RANGES: Record<MetricType, { min: number; max: number }> = {
  STEPS: { min: 0, max: 10_000 },
  HEART_RATE: { min: 25, max: 240 },
  SPO2: { min: 50, max: 100 },
  CALORIES: { min: 0, max: 2_000 },
  DISTANCE_METERS: { min: 0, max: 50_000 },
  SLEEP_MINUTES: { min: 0, max: 60 },
  BATTERY_PERCENT: { min: 0, max: 100 },
  LEFT_EARBUD_BATTERY: { min: 0, max: 100 },
  RIGHT_EARBUD_BATTERY: { min: 0, max: 100 },
  CASE_BATTERY: { min: 0, max: 100 },
};

const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;

export function validateReadings(model: DeviceModelDefinition, readings: TelemetryReading[], now: Date): string[] {
  const problems: string[] = [];
  readings.forEach((reading, index) => {
    if (!model.metrics.includes(reading.metric)) {
      problems.push(`readings[${index}]: metric ${reading.metric} is not supported by ${model.model}`);
      return;
    }
    const range = METRIC_RANGES[reading.metric];
    if (!Number.isFinite(reading.value) || reading.value < range.min || reading.value > range.max) {
      problems.push(`readings[${index}]: ${reading.metric} value ${reading.value} is outside ${range.min}-${range.max}`);
    }
    const time = new Date(reading.recordedAt).getTime();
    if (Number.isNaN(time)) {
      problems.push(`readings[${index}]: recordedAt is not a valid timestamp`);
    } else if (time > now.getTime() + MAX_FUTURE_SKEW_MS) {
      problems.push(`readings[${index}]: recordedAt is in the future`);
    } else if (time < now.getTime() - MAX_AGE_MS) {
      problems.push(`readings[${index}]: recordedAt is older than 365 days`);
    }
  });
  return problems;
}

@Injectable()
export class TelemetryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Client-facing ingestion: the caller must own a connected device and send only supported metrics. */
  async ingestForOwner(userId: string, deviceId: string, readings: TelemetryReading[]): Promise<TelemetryIngestResult> {
    const device = await requireOwnedDevice(this.prisma, userId, deviceId);
    if (device.connectionState !== 'CONNECTED') {
      throw new ConflictException('Device must be connected before telemetry can be ingested');
    }
    const model = this.modelOf(device);
    const problems = validateReadings(model, readings, new Date());
    if (problems.length > 0) {
      throw new BadRequestException(problems);
    }
    return this.ingestValidated(device, model, readings);
  }

  /** Stores readings idempotently. Duplicates (same device, metric and timestamp) are skipped, not re-inserted. */
  async ingestValidated(
    device: Device,
    model: DeviceModelDefinition,
    readings: TelemetryReading[],
  ): Promise<TelemetryIngestResult> {
    let accepted = 0;
    for (let offset = 0; offset < readings.length; offset += CHUNK_SIZE) {
      const chunk = readings.slice(offset, offset + CHUNK_SIZE).map((reading) => ({
        deviceId: device.id,
        metric: reading.metric,
        value: reading.value,
        recordedAt: new Date(reading.recordedAt),
      }));
      const result = await this.prisma.deviceTelemetry.createMany({ data: chunk, skipDuplicates: true });
      accepted += result.count;
    }
    const result: TelemetryIngestResult = { accepted, duplicatesSkipped: readings.length - accepted };

    await this.applyBatteryReadings(device, model, readings);
    this.realtime.emitToUser(device.userId, REALTIME_EVENTS.deviceTelemetryReceived, {
      deviceId: device.id,
      ...result,
    });
    return result;
  }

  async listRaw(userId: string, deviceId: string, query: TelemetryQueryDto) {
    await requireOwnedDevice(this.prisma, userId, deviceId);
    const where: Prisma.DeviceTelemetryWhereInput = {
      deviceId,
      ...(query.metric ? { metric: query.metric } : {}),
      ...this.timeRange(query.from, query.to),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.deviceTelemetry.findMany({ where, orderBy: { recordedAt: 'desc' }, ...pageRange(query) }),
      this.prisma.deviceTelemetry.count({ where }),
    ]);
    return {
      items: items.map((row) => ({ metric: row.metric, value: row.value, recordedAt: row.recordedAt.toISOString() })),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  async latest(userId: string, deviceId: string): Promise<Record<string, { value: number; recordedAt: string } | null>> {
    const device = await requireOwnedDevice(this.prisma, userId, deviceId);
    const model = this.modelOf(device);
    const entries = await Promise.all(
      model.metrics.map(async (metric) => {
        const row = await this.prisma.deviceTelemetry.findFirst({
          where: { deviceId, metric },
          orderBy: { recordedAt: 'desc' },
        });
        return [metric, row ? { value: row.value, recordedAt: row.recordedAt.toISOString() } : null] as const;
      }),
    );
    return Object.fromEntries(entries);
  }

  /** Hourly or daily averages for one metric on one device, computed in PostgreSQL. */
  async history(
    userId: string,
    deviceId: string,
    metric: MetricType,
    bucket: 'hour' | 'day',
    from?: string,
    to?: string,
  ) {
    const device = await requireOwnedDevice(this.prisma, userId, deviceId);
    if (!this.modelOf(device).metrics.includes(metric)) {
      throw new BadRequestException(`Metric ${metric} is not supported by this device`);
    }
    const range = this.timeRange(from, to);
    const rows = await this.prisma.$queryRaw<
      { bucket: Date; count: number; avg: number; min: number; max: number }[]
    >`
      SELECT date_trunc(${bucket}::text, t."recordedAt") AS bucket,
             COUNT(*)::int AS count,
             AVG(t.value)::float AS avg,
             MIN(t.value)::float AS min,
             MAX(t.value)::float AS max
      FROM device_telemetry t
      WHERE t."deviceId" = ${deviceId}::uuid
        AND t.metric = ${metric}::"MetricType"
        AND t."recordedAt" >= ${range.recordedAt?.gte ?? new Date(0)}
        AND t."recordedAt" <= ${range.recordedAt?.lte ?? new Date(8640000000000000)}
      GROUP BY 1
      ORDER BY 1
    `;
    return rows.map((row) => ({
      bucket: row.bucket.toISOString(),
      metric,
      count: row.count,
      avg: row.avg,
      min: row.min,
      max: row.max,
    }));
  }

  modelOf(device: Device): DeviceModelDefinition {
    const model = findModel(device.modelKey);
    if (!model) {
      throw new ConflictException(`Unknown device model ${device.modelKey}`);
    }
    return model;
  }

  private async applyBatteryReadings(device: Device, model: DeviceModelDefinition, readings: TelemetryReading[]) {
    const batteryReadings = readings.filter((reading) => reading.metric === 'BATTERY_PERCENT');
    if (batteryReadings.length === 0 || !model.metrics.includes('BATTERY_PERCENT')) {
      return;
    }
    const latest = batteryReadings.reduce((a, b) => (new Date(a.recordedAt) > new Date(b.recordedAt) ? a : b));
    const level = Math.round(latest.value);
    if (level === device.batteryLevel) {
      return;
    }
    await this.prisma.device.update({ where: { id: device.id }, data: { batteryLevel: level } });
    this.realtime.emitToUser(device.userId, REALTIME_EVENTS.deviceBatteryUpdated, { deviceId: device.id, batteryLevel: level });
    const crossedLow = (device.batteryLevel ?? 100) > LOW_BATTERY_THRESHOLD && level <= LOW_BATTERY_THRESHOLD;
    if (crossedLow) {
      await this.notifications.create(
        device.userId,
        'LOW_BATTERY',
        `${device.displayName} battery is low`,
        `Battery is at ${level}%. Charge the device to keep syncing.`,
      );
    }
  }

  private timeRange(from?: string, to?: string): { recordedAt?: { gte?: Date; lte?: Date } } {
    if (!from && !to) {
      return {};
    }
    return { recordedAt: { ...(from ? { gte: new Date(from) } : {}), ...(to ? { lte: new Date(to) } : {}) } };
  }
}
