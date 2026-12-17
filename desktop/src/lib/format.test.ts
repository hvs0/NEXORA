import { describe, expect, it } from 'vitest';
import { formatBytes, formatCountdown, formatDateTime, percent, secondsUntil } from './format';

describe('formatBytes', () => {
  it('formats units with sensible precision', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes('512')).toBe('512 B');
    expect(formatBytes(1024)).toBe('1.00 KB');
    expect(formatBytes(1536)).toBe('1.50 KB');
    expect(formatBytes(8 * 1024 * 1024)).toBe('8.00 MB');
    expect(formatBytes(15 * 1024 ** 3)).toBe('15.0 GB');
  });
  it('handles 64-bit size strings beyond 2^53 without throwing', () => {
    expect(formatBytes('9007199254740993').endsWith('TB')).toBe(true);
  });
  it('treats invalid input as zero', () => {
    expect(formatBytes('abc')).toBe('0 B');
    expect(formatBytes(-5)).toBe('0 B');
  });
});

describe('secondsUntil and formatCountdown', () => {
  it('counts down and never goes negative', () => {
    const now = Date.parse('2026-12-17T10:00:00Z');
    expect(secondsUntil('2026-12-17T10:02:30Z', now)).toBe(150);
    expect(secondsUntil('2026-12-17T09:59:00Z', now)).toBe(0);
    expect(secondsUntil('not a date', now)).toBe(0);
  });
  it('formats mm:ss', () => {
    expect(formatCountdown(0)).toBe('00:00');
    expect(formatCountdown(65)).toBe('01:05');
    expect(formatCountdown(-3)).toBe('00:00');
  });
});

describe('percent', () => {
  it('computes a clamped percentage and guards divide-by-zero', () => {
    expect(percent('50', '200')).toBe(25);
    expect(percent(0, 0)).toBe(0);
    expect(percent(300, 200)).toBe(100);
    expect(percent('x', 10)).toBe(0);
  });
});

describe('formatDateTime', () => {
  it('shows a dash for missing or invalid dates', () => {
    expect(formatDateTime(null)).toBe('—');
    expect(formatDateTime('nope')).toBe('—');
  });
});
