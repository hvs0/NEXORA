import { describe, expect, it } from 'vitest';
import { buildQuery, formatBytes, formatRelative, transferPercent, transferStateLabel } from './format';

describe('formatBytes', () => {
  it('formats decimal byte strings using binary units', () => {
    expect(formatBytes('0')).toBe('0 B');
    expect(formatBytes('1023')).toBe('1023 B');
    expect(formatBytes('1024')).toBe('1.0 KB');
    expect(formatBytes('1572864')).toBe('1.5 MB');
    expect(formatBytes('4294967296')).toBe('4.0 GB');
  });

  it('returns a dash for values that are not numbers', () => {
    expect(formatBytes('abc')).toBe('—');
    expect(formatBytes('-5')).toBe('—');
  });
});

describe('transferPercent', () => {
  it('computes percentages with BigInt precision for large sizes', () => {
    expect(transferPercent('50', '100')).toBe(50);
    expect(transferPercent('9007199254740993', '18014398509481986')).toBe(50);
  });

  it('clamps to 0-100 and handles a zero total', () => {
    expect(transferPercent('200', '100')).toBe(100);
    expect(transferPercent('0', '0')).toBe(0);
    expect(transferPercent('-1', '100')).toBe(0);
  });
});

describe('formatRelative', () => {
  const now = Date.parse('2026-12-17T12:00:00Z');
  it('describes recent times in plain language', () => {
    expect(formatRelative('2026-12-17T11:59:30Z', now)).toBe('just now');
    expect(formatRelative('2026-12-17T11:30:00Z', now)).toBe('30 min ago');
    expect(formatRelative('2026-12-17T09:00:00Z', now)).toBe('3 h ago');
    expect(formatRelative('2026-12-15T12:00:00Z', now)).toBe('2 d ago');
  });

  it('says Never for a missing value', () => {
    expect(formatRelative(null, now)).toBe('Never');
  });
});

describe('buildQuery and labels', () => {
  it('omits undefined params and returns an empty string when none are set', () => {
    expect(buildQuery({ page: 2, limit: 20, unread: undefined })).toBe('?page=2&limit=20');
    expect(buildQuery({})).toBe('');
  });

  it('labels transfer states, falling back to the raw value', () => {
    expect(transferStateLabel('TRANSFERRING')).toBe('Transferring');
    expect(transferStateLabel('SOMETHING_NEW')).toBe('SOMETHING_NEW');
  });
});
