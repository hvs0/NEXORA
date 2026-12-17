/**
 * Public contract between NEXORA clients (web, Android) and the backend API.
 * Only DTO shapes and constants live here. No backend internals.
 */

export const DEVICE_CATEGORIES = ['SMARTWATCH', 'TWS_EARBUDS', 'HEADPHONES', 'FITNESS_BAND', 'OTHER'] as const;
export type DeviceCategory = (typeof DEVICE_CATEGORIES)[number];

export const DATA_SOURCES = ['LIVE_HARDWARE', 'OFFICIAL_INTEGRATION', 'SIMULATED'] as const;
export type DataSource = (typeof DATA_SOURCES)[number];

export const CONNECTION_STATES = ['CONNECTED', 'DISCONNECTED'] as const;
export type ConnectionState = (typeof CONNECTION_STATES)[number];

export const METRICS = [
  'STEPS',
  'HEART_RATE',
  'SPO2',
  'CALORIES',
  'DISTANCE_METERS',
  'SLEEP_MINUTES',
  'BATTERY_PERCENT',
  'LEFT_EARBUD_BATTERY',
  'RIGHT_EARBUD_BATTERY',
  'CASE_BATTERY',
] as const;
export type MetricType = (typeof METRICS)[number];

export const NOTIFICATION_TYPES = ['CONNECTION', 'LOW_BATTERY', 'SYNC_FAILURE', 'STATUS_CHANGE', 'SYSTEM'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const ANALYTICS_PERIODS = ['daily', 'weekly', 'monthly'] as const;
export type AnalyticsPeriod = (typeof ANALYTICS_PERIODS)[number];

export interface PublicUser {
  id: string;
  email: string;
  displayName: string;
  role: 'USER' | 'ADMIN';
  emailVerified: boolean;
  createdAt: string;
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresIn: number;
  user: PublicUser;
}

export interface DeviceCapability {
  operation: 'discover' | 'connect' | 'disconnect' | 'getBattery' | 'getDeviceInfo' | 'subscribeToMetrics' | 'sync' | 'executeCommand';
  supported: boolean;
  reason?: string;
}

export interface DeviceDto {
  id: string;
  brand: string;
  model: string;
  category: DeviceCategory;
  displayName: string;
  serialNumber: string;
  connectionState: ConnectionState;
  dataSource: DataSource;
  firmwareVersion: string | null;
  batteryLevel: number | null;
  lastSyncAt: string | null;
  connectedAt: string | null;
  createdAt: string;
}

export interface DeviceModelDto {
  key: string;
  brand: string;
  model: string;
  category: DeviceCategory;
  dataSource: DataSource;
  publishedSpecs: {
    batteryHours: number | null;
    bluetoothVersion: string;
    ancSupported: boolean;
    waterResistance: string | null;
    sensors: string[];
    connectivity: string[];
    features: string[];
  };
  metrics: MetricType[];
}

export interface TelemetryReading {
  metric: MetricType;
  value: number;
  recordedAt: string;
}

export interface TelemetryIngestResult {
  accepted: number;
  duplicatesSkipped: number;
}

export interface AnalyticsBucket {
  bucket: string;
  metric: MetricType;
  count: number;
  sum: number;
  avg: number;
  min: number;
  max: number;
}

export interface NotificationDto {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  readAt: string | null;
  createdAt: string;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

export interface ApiErrorBody {
  statusCode: number;
  message: string | string[];
  error: string;
  path: string;
  timestamp: string;
}

export const REALTIME_EVENTS = {
  deviceConnected: 'device:connected',
  deviceDisconnected: 'device:disconnected',
  deviceBatteryUpdated: 'device:battery_updated',
  deviceTelemetryReceived: 'device:telemetry_received',
  deviceSyncStarted: 'device:sync_started',
  deviceSyncCompleted: 'device:sync_completed',
  notificationCreated: 'notification:created',
} as const;
