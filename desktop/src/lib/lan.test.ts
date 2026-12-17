import { describe, expect, it } from 'vitest';
import { bindErrorText, shortFingerprint, stateLabel, transferTotals, type IncomingTransfer } from './lan';

const transfer = (files: Array<{ size: number; bytesReceived: number }>): IncomingTransfer => ({
  id: 't1',
  deviceId: 'phone-aaaa-0001',
  state: 'active',
  created: 0,
  files: files.map((f, i) => ({ id: `f${i}`, name: `f${i}.bin`, size: f.size, bytesReceived: f.bytesReceived, savedAs: null })),
});

describe('transferTotals', () => {
  it('sums bytes across files and rounds the percentage', () => {
    const t = transfer([
      { size: 1000, bytesReceived: 1000 },
      { size: 3000, bytesReceived: 1000 },
    ]);
    expect(transferTotals(t)).toEqual({ done: 2000, total: 4000, percent: 50 });
  });

  it('never counts more bytes than a file declares', () => {
    expect(transferTotals(transfer([{ size: 10, bytesReceived: 99 }])).done).toBe(10);
  });

  it('reports zero for an empty transfer instead of dividing by zero', () => {
    expect(transferTotals(transfer([])).percent).toBe(0);
  });
});

describe('labels and messages', () => {
  it('names every transfer state', () => {
    expect(stateLabel('pending')).toBe('Waiting for your approval');
    expect(stateLabel('declined')).toBe('Declined');
  });

  it('gives an actionable message for each known bind failure', () => {
    expect(bindErrorText('port_in_use')).toMatch(/another program/i);
    expect(bindErrorText('blocked_by_permission_or_firewall')).toMatch(/firewall/i);
    expect(bindErrorText('something_new')).toMatch(/retries/i);
  });

  it('shows a short fingerprint in groups of four for comparison', () => {
    expect(shortFingerprint('abcdef0123456789' + 'f'.repeat(48))).toBe('ABCD EF01 2345 6789');
  });
});
