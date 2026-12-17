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

export type FileTransferStatus = 'PENDING' | 'TRANSFERRING' | 'COMPLETED' | 'FAILED';

export interface TransferFile {
  id: string;
  index: number;
  name: string;
  mimeType: string;
  sizeBytes: string;
  bytesReceived: string;
  sha256: string;
  status: FileTransferStatus;
  completedAt: string | null;
}

export interface TransferSession {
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
  files: TransferFile[];
}

const LABELS: Record<TransferState, string> = {
  QUEUED: 'Queued',
  CONNECTING: 'Connecting',
  TRANSFERRING: 'Transferring',
  VERIFYING: 'Verifying',
  COMPLETED: 'Completed',
  PAUSED: 'Paused',
  CANCELLED: 'Cancelled',
  FAILED: 'Failed',
  INTERRUPTED: 'Interrupted',
};

export function statusLabel(s: TransferState): string {
  return LABELS[s] ?? s;
}

export function isTerminal(s: TransferState): boolean {
  return s === 'COMPLETED' || s === 'CANCELLED' || s === 'FAILED';
}

/** Pause is offered while the session is still moving or waiting. */
export function canPause(s: TransferState): boolean {
  return s === 'QUEUED' || s === 'CONNECTING' || s === 'TRANSFERRING' || s === 'INTERRUPTED';
}

/** Resume is offered only where the backend accepts PAUSED/INTERRUPTED -> QUEUED. */
export function canResume(s: TransferState): boolean {
  return s === 'PAUSED' || s === 'INTERRUPTED';
}

/** Cancel is offered for any non-terminal session (backend rejects others). */
export function canCancel(s: TransferState): boolean {
  return !isTerminal(s);
}

/** A file is verified only when the server has checked its SHA-256 and marked it COMPLETED. */
export function isVerified(file: Pick<TransferFile, 'status'>): boolean {
  return file.status === 'COMPLETED';
}

/** Whether this PC is the sender of the session. */
export function isSentByMe(session: Pick<TransferSession, 'senderId'>, myClientId: string | null | undefined): boolean {
  return typeof myClientId === 'string' && session.senderId === myClientId;
}

/** Sender-side upload is needed for a file that the server has not fully received. */
export function needsUpload(file: Pick<TransferFile, 'bytesReceived' | 'sizeBytes'>): boolean {
  return BigInt(file.bytesReceived) < BigInt(file.sizeBytes);
}

const MIME: Record<string, string> = {
  txt: 'text/plain',
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  zip: 'application/zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

/** Best-effort MIME type from the extension; the backend requires `type/subtype` and falls back to octet-stream. */
export function mimeFromName(name: string): string {
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  return MIME[ext] ?? 'application/octet-stream';
}
