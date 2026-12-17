import { ConflictException } from '@nestjs/common';

/**
 * Transfer session state machine. Pure and framework-free so it can be unit tested.
 *
 *   QUEUED -> CONNECTING -> TRANSFERRING -> VERIFYING -> COMPLETED
 *   any non-terminal -> PAUSED | CANCELLED
 *   TRANSFERRING | CONNECTING -> INTERRUPTED (stale connection)
 *   INTERRUPTED | PAUSED -> QUEUED (resume)
 *   TRANSFERRING | VERIFYING -> FAILED
 */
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

const TRANSITIONS: Record<TransferState, readonly TransferState[]> = {
  QUEUED: ['CONNECTING', 'TRANSFERRING', 'PAUSED', 'CANCELLED'],
  CONNECTING: ['TRANSFERRING', 'INTERRUPTED', 'PAUSED', 'CANCELLED'],
  TRANSFERRING: ['VERIFYING', 'FAILED', 'INTERRUPTED', 'PAUSED', 'CANCELLED'],
  VERIFYING: ['COMPLETED', 'FAILED'],
  PAUSED: ['QUEUED', 'CANCELLED'],
  INTERRUPTED: ['QUEUED', 'TRANSFERRING', 'PAUSED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
  FAILED: [],
};

export const TERMINAL_STATES: readonly TransferState[] = ['COMPLETED', 'CANCELLED', 'FAILED'];

export function canTransition(from: TransferState, to: TransferState): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: TransferState, to: TransferState): void {
  if (!canTransition(from, to)) {
    throw new ConflictException(`Transfer cannot move from ${from} to ${to}`);
  }
}

export function isTerminal(state: TransferState): boolean {
  return TERMINAL_STATES.includes(state);
}

/** Chunks may only be accepted while a session is actively moving data. */
export function acceptsChunks(state: TransferState): boolean {
  return state === 'QUEUED' || state === 'CONNECTING' || state === 'TRANSFERRING' || state === 'INTERRUPTED';
}
