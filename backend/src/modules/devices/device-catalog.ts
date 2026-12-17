import type { DataSource, DeviceCategory, DeviceModelDto, MetricType } from '@nexora/shared-types';

export type DeviceModelDefinition = DeviceModelDto;

const WATCH_METRICS: MetricType[] = ['STEPS', 'HEART_RATE', 'SPO2', 'CALORIES', 'DISTANCE_METERS', 'SLEEP_MINUTES', 'BATTERY_PERCENT'];
const EARBUD_METRICS: MetricType[] = ['LEFT_EARBUD_BATTERY', 'RIGHT_EARBUD_BATTERY', 'CASE_BATTERY'];
const HEADPHONE_METRICS: MetricType[] = ['BATTERY_PERCENT'];

/**
 * Every entry is a simulation profile. Published specs are placeholders modelled on typical
 * category values and are NOT manufacturer data. The Noise entries are simulated names only;
 * NEXORA is not affiliated with Noise and does not use its hardware protocols.
 */
export const DEVICE_CATALOG: readonly DeviceModelDefinition[] = [
  {
    key: 'nexora-smartwatch-sim',
    brand: 'NEXORA',
    model: 'Pulse Smartwatch (simulated)',
    category: 'SMARTWATCH',
    dataSource: 'SIMULATED',
    metrics: WATCH_METRICS,
    publishedSpecs: {
      batteryHours: 120,
      bluetoothVersion: 'BLE 5.3',
      ancSupported: false,
      waterResistance: '5 ATM',
      sensors: ['Optical heart rate', 'SpO2', 'Accelerometer', 'Gyroscope'],
      connectivity: ['Bluetooth LE'],
      features: ['Step tracking', 'Sleep duration', 'Workout sessions', 'Notifications'],
    },
  },
  {
    key: 'nexora-tws-sim',
    brand: 'NEXORA',
    model: 'Bud Air TWS (simulated)',
    category: 'TWS_EARBUDS',
    dataSource: 'SIMULATED',
    metrics: EARBUD_METRICS,
    publishedSpecs: {
      batteryHours: 6,
      bluetoothVersion: 'BLE 5.3',
      ancSupported: true,
      waterResistance: 'IPX4',
      sensors: ['Touch', 'Accelerometer'],
      connectivity: ['Bluetooth LE', 'Classic Bluetooth A2DP'],
      features: ['ANC modes', 'Transparency mode', 'Equalizer presets', 'Volume control', 'Playback control'],
    },
  },
  {
    key: 'nexora-headphones-sim',
    brand: 'NEXORA',
    model: 'Aura Headphones (simulated)',
    category: 'HEADPHONES',
    dataSource: 'SIMULATED',
    metrics: HEADPHONE_METRICS,
    publishedSpecs: {
      batteryHours: 40,
      bluetoothVersion: 'BLE 5.2',
      ancSupported: true,
      waterResistance: null,
      sensors: [],
      connectivity: ['Bluetooth LE', 'Classic Bluetooth A2DP'],
      features: ['ANC modes', 'Equalizer presets', 'Volume control', 'Playback control'],
    },
  },
  {
    key: 'generic-smartwatch-sim',
    brand: 'Generic',
    model: 'Smartwatch (simulated)',
    category: 'SMARTWATCH',
    dataSource: 'SIMULATED',
    metrics: WATCH_METRICS,
    publishedSpecs: {
      batteryHours: 72,
      bluetoothVersion: 'BLE 5.0',
      ancSupported: false,
      waterResistance: '3 ATM',
      sensors: ['Optical heart rate', 'Accelerometer'],
      connectivity: ['Bluetooth LE'],
      features: ['Step tracking', 'Sleep duration', 'Notifications'],
    },
  },
  {
    key: 'generic-fitness-band-sim',
    brand: 'Generic',
    model: 'Fitness Band (simulated)',
    category: 'FITNESS_BAND',
    dataSource: 'SIMULATED',
    metrics: WATCH_METRICS,
    publishedSpecs: {
      batteryHours: 168,
      bluetoothVersion: 'BLE 5.0',
      ancSupported: false,
      waterResistance: '5 ATM',
      sensors: ['Optical heart rate', 'SpO2', 'Accelerometer'],
      connectivity: ['Bluetooth LE'],
      features: ['Step tracking', 'Sleep duration', 'Calorie estimate'],
    },
  },
  {
    key: 'generic-earbuds-sim',
    brand: 'Generic',
    model: 'TWS Earbuds (simulated)',
    category: 'TWS_EARBUDS',
    dataSource: 'SIMULATED',
    metrics: EARBUD_METRICS,
    publishedSpecs: {
      batteryHours: 5,
      bluetoothVersion: 'BLE 5.0',
      ancSupported: false,
      waterResistance: 'IPX4',
      sensors: ['Touch'],
      connectivity: ['Bluetooth LE'],
      features: ['Volume control', 'Playback control'],
    },
  },
  {
    key: 'generic-headphones-sim',
    brand: 'Generic',
    model: 'Headphones (simulated)',
    category: 'HEADPHONES',
    dataSource: 'SIMULATED',
    metrics: HEADPHONE_METRICS,
    publishedSpecs: {
      batteryHours: 30,
      bluetoothVersion: 'BLE 5.0',
      ancSupported: false,
      waterResistance: null,
      sensors: [],
      connectivity: ['Bluetooth LE', 'Classic Bluetooth A2DP'],
      features: ['Volume control', 'Playback control'],
    },
  },
];

export function findModel(key: string): DeviceModelDefinition | undefined {
  return DEVICE_CATALOG.find((model) => model.key === key);
}

export function categoryOf(key: string): DeviceCategory {
  return findModel(key)?.category ?? 'OTHER';
}

export function dataSourceOf(key: string): DataSource {
  return findModel(key)?.dataSource ?? 'SIMULATED';
}
