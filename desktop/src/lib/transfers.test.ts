import { describe, expect, it } from 'vitest';
import {
  canCancel,
  canPause,
  canResume,
  isSentByMe,
  isVerified,
  mimeFromName,
  needsUpload,
  type TransferState,
} from './transfers';

const ALL: TransferState[] = ['QUEUED', 'CONNECTING', 'TRANSFERRING', 'VERIFYING', 'COMPLETED', 'PAUSED', 'CANCELLED', 'FAILED', 'INTERRUPTED'];

describe('transfer action availability mirrors backend state machine', () => {
  it('pause only from non-terminal active states', () => {
    expect(ALL.filter(canPause).sort()).toEqual(['CONNECTING', 'INTERRUPTED', 'QUEUED', 'TRANSFERRING'].sort());
  });
  it('resume only from PAUSED or INTERRUPTED', () => {
    expect(ALL.filter(canResume).sort()).toEqual(['INTERRUPTED', 'PAUSED']);
  });
  it('cancel from any non-terminal state', () => {
    expect(canCancel('COMPLETED')).toBe(false);
    expect(canCancel('FAILED')).toBe(false);
    expect(canCancel('CANCELLED')).toBe(false);
    expect(canCancel('PAUSED')).toBe(true);
    expect(canCancel('VERIFYING')).toBe(true);
  });
});

describe('verification and direction', () => {
  it('only COMPLETED files count as verified', () => {
    expect(isVerified({ status: 'COMPLETED' })).toBe(true);
    expect(isVerified({ status: 'TRANSFERRING' })).toBe(false);
    expect(isVerified({ status: 'FAILED' })).toBe(false);
  });
  it('identifies sent sessions by sender id', () => {
    expect(isSentByMe({ senderId: 'a' }, 'a')).toBe(true);
    expect(isSentByMe({ senderId: 'a' }, 'b')).toBe(false);
    expect(isSentByMe({ senderId: 'a' }, null)).toBe(false);
    expect(isSentByMe({ senderId: 'a' }, undefined)).toBe(false);
  });
});

describe('needsUpload', () => {
  it('uses 64-bit arithmetic on size strings', () => {
    expect(needsUpload({ bytesReceived: '0', sizeBytes: '10' })).toBe(true);
    expect(needsUpload({ bytesReceived: '10', sizeBytes: '10' })).toBe(false);
    expect(needsUpload({ bytesReceived: '9007199254740992', sizeBytes: '9007199254740993' })).toBe(true);
  });
});

describe('mimeFromName', () => {
  it('maps known extensions and falls back to octet-stream', () => {
    expect(mimeFromName('IMG_2041.JPG')).toBe('image/jpeg');
    expect(mimeFromName('notes')).toBe('application/octet-stream');
    expect(mimeFromName('archive.unknownext')).toBe('application/octet-stream');
  });
});
