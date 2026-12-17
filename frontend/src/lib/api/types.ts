/**
 * Response shapes the web app reads from the NEXORA REST API.
 * Mirrors packages/shared-types and backend/src/modules. Kept local so the frontend
 * builds as a standalone package. If the backend shapes change, update these and the Zod schemas.
 */

export type Role = 'USER' | 'ADMIN';

export interface PublicUser {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  emailVerified: boolean;
  createdAt: string;
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresIn: number;
  user: PublicUser;
}

/** Session returned to the browser by the same-origin BFF. The refresh token never appears here. */
export interface BrowserSession {
  accessToken: string;
  accessTokenExpiresIn: number;
  user: PublicUser;
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

export type DeviceCategory = 'SMARTWATCH' | 'TWS_EARBUDS' | 'HEADPHONES' | 'FITNESS_BAND' | 'OTHER';
export type DataSource = 'LIVE_HARDWARE' | 'OFFICIAL_INTEGRATION' | 'SIMULATED';
export type ConnectionState = 'CONNECTED' | 'DISCONNECTED';

export type MetricType =
  | 'STEPS'
  | 'HEART_RATE'
  | 'SPO2'
  | 'CALORIES'
  | 'DISTANCE_METERS'
  | 'SLEEP_MINUTES'
  | 'BATTERY_PERCENT'
  | 'LEFT_EARBUD_BATTERY'
  | 'RIGHT_EARBUD_BATTERY'
  | 'CASE_BATTERY';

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

export interface LatestReading {
  value: number;
  recordedAt: string;
}

/** GET /devices/:id/telemetry/latest. Keys are metric names; null means no reading yet. */
export type LatestTelemetry = Partial<Record<MetricType, LatestReading | null>>;

export interface HistoryBucket {
  bucket: string;
  metric: MetricType;
  count: number;
  avg: number;
  min: number;
  max: number;
}

export type NotificationType = 'CONNECTION' | 'LOW_BATTERY' | 'SYNC_FAILURE' | 'STATUS_CHANGE' | 'SYSTEM';

export interface NotificationDto {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  readAt: string | null;
  createdAt: string;
}

export type ClientPlatform = 'ANDROID' | 'WINDOWS';

/** GET /clients item (backend PairedClientView). */
export interface PairedClient {
  id: string;
  name: string;
  platform: ClientPlatform;
  lastSeenAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

/** POST /pairing/tokens. `payload` is the JSON string encoded into the QR code. */
export interface PairingToken {
  token: string;
  expiresAt: string;
  payload: string;
}

export type TransferState =
  | 'QUEUED'
  | 'CONNECTING'
  | 'TRANSFERRING'
  | 'VERIFYING'
  | 'COMPLETED'
  | 'PAUSED'
  | 'CANCELLED'
  | 'FAILED'
  | 'INTERRUPTED';

export type TransferFileStatus = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED' | 'VERIFIED';

/** Byte counts are decimal strings because they can exceed Number.MAX_SAFE_INTEGER. */
export interface TransferFileDto {
  id: string;
  index: number;
  name: string;
  mimeType: string;
  sizeBytes: string;
  bytesReceived: string;
  sha256: string;
  status: TransferFileStatus | string;
  completedAt: string | null;
}

export interface TransferSessionDto {
  id: string;
  status: TransferState;
  senderId: string;
  receiverId: string;
  failureReason: string | null;
  totalBytes: string;
  transferredBytes: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  files: TransferFileDto[];
}

/** GET /devices/discovery item: a simulation profile from the catalog plus adapter availability. */
export interface DeviceModelInfo {
  key: string;
  brand: string;
  model: string;
  category: DeviceCategory;
  dataSource: DataSource;
  metrics: MetricType[];
  adapterAvailable: boolean;
  adapterLabel: string;
  adapterReason: string | null;
}
