import type { MetricType, TelemetryReading } from '@nexora/shared-types';
import type { DeviceModelDefinition } from '../../devices/device-catalog';

export const SLOT_MS = 15 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

interface BatteryProfile {
  cycleMs: number;
  floor: number;
}

const BATTERY_PROFILES: Partial<Record<MetricType, BatteryProfile>> = {
  BATTERY_PERCENT: { cycleMs: 3 * DAY_MS, floor: 25 },
  CASE_BATTERY: { cycleMs: 4 * DAY_MS, floor: 30 },
  LEFT_EARBUD_BATTERY: { cycleMs: DAY_MS, floor: 15 },
  RIGHT_EARBUD_BATTERY: { cycleMs: DAY_MS, floor: 15 },
};

/** FNV-1a 32-bit hash. Turns a device identity into a stable seed. */
export function hashSeed(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** Mulberry32 PRNG. Same seed always yields the same sequence. */
export function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Relative daytime activity for a UTC hour, 0 (asleep / idle) to 1 (peak movement). */
export function activityForHour(hourUtc: number): number {
  if (hourUtc < 7 || hourUtc >= 23) return 0;
  if (hourUtc < 9) return 0.7;
  if (hourUtc < 12) return 0.4;
  if (hourUtc < 14) return 0.3;
  if (hourUtc < 18) return 0.5;
  if (hourUtc < 21) return 0.8;
  return 0.35;
}

/**
 * Battery follows a sawtooth: drains from 100 to the profile floor across one cycle, then recharges.
 * The phase offset comes from the device seed so each simulated device looks different.
 */
export function batteryLevelAt(metric: MetricType, seed: number, timestampMs: number): number | null {
  const profile = BATTERY_PROFILES[metric];
  if (!profile) return null;
  const offset = (seed % profile.cycleMs) >>> 0;
  const phase = ((timestampMs + offset) % profile.cycleMs) / profile.cycleMs;
  const level = Math.round(100 - phase * (100 - profile.floor));
  if (metric === 'RIGHT_EARBUD_BATTERY') {
    return Math.max(0, Math.min(100, level + ((seed % 5) - 2)));
  }
  return level;
}

export function slotIndexOf(timestampMs: number): number {
  return Math.floor(timestampMs / SLOT_MS);
}

/**
 * Deterministic telemetry for every 15-minute slot in [fromMs, toMs].
 * Values depend only on (model, serial, slot), so overlapping sync windows produce identical rows.
 * Duplicate inserts are then rejected by the (deviceId, metric, recordedAt) unique key.
 */
export function generateReadings(
  model: DeviceModelDefinition,
  serialNumber: string,
  fromMs: number,
  toMs: number,
): TelemetryReading[] {
  const seed = hashSeed(`${model.key}:${serialNumber}`);
  const readings: TelemetryReading[] = [];
  const firstSlot = Math.ceil(fromMs / SLOT_MS);
  const lastSlot = Math.floor(toMs / SLOT_MS);

  for (let slot = firstSlot; slot <= lastSlot; slot += 1) {
    const timestampMs = slot * SLOT_MS;
    const hour = new Date(timestampMs).getUTCHours();
    const random = createRandom(seed ^ Math.imul(slot, 0x9e3779b1));
    const activity = activityForHour(hour);
    const asleep = hour >= 23 || hour < 7;
    const recordedAt = new Date(timestampMs).toISOString();
    const steps = asleep ? 0 : Math.round(activity * 320 * (0.4 + random() * 1.2));

    for (const metric of model.metrics) {
      const value = sampleMetric(metric, { activity, asleep, steps, random, seed, timestampMs });
      if (value !== null) {
        readings.push({ metric, value, recordedAt });
      }
    }
  }
  return readings;
}

interface SampleContext {
  activity: number;
  asleep: boolean;
  steps: number;
  random: () => number;
  seed: number;
  timestampMs: number;
}

function sampleMetric(metric: MetricType, ctx: SampleContext): number | null {
  switch (metric) {
    case 'STEPS':
      return ctx.steps;
    case 'DISTANCE_METERS':
      return Math.round(ctx.steps * 0.72);
    case 'CALORIES':
      return Number((1.2 + ctx.activity * 5 + ctx.random() * 0.4).toFixed(1));
    case 'HEART_RATE':
      return Math.round(ctx.asleep ? 52 + ctx.random() * 6 : 64 + ctx.activity * 45 + ctx.random() * 8);
    case 'SPO2':
      return Math.round(ctx.asleep ? 94 + ctx.random() * 3 : 97 + ctx.random() * 2);
    case 'SLEEP_MINUTES':
      return ctx.asleep ? 15 : 0;
    default:
      return batteryLevelAt(metric, ctx.seed, ctx.timestampMs);
  }
}

/** Current simulated battery snapshot for every battery metric a model exposes. */
export function batterySnapshot(
  model: DeviceModelDefinition,
  serialNumber: string,
  timestampMs: number,
): Partial<Record<MetricType, number>> {
  const seed = hashSeed(`${model.key}:${serialNumber}`);
  const snapshot: Partial<Record<MetricType, number>> = {};
  for (const metric of model.metrics) {
    const level = batteryLevelAt(metric, seed, timestampMs);
    if (level !== null) {
      snapshot[metric] = level;
    }
  }
  return snapshot;
}
