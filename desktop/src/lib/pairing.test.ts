import { describe, expect, it } from 'vitest';
import { isPlausiblePairingToken, pairingPayload } from './pairing';

describe('pairingPayload', () => {
  it('encodes the documented QR payload shape', () => {
    expect(JSON.parse(pairingPayload('abc_DEF-123'))).toEqual({ v: 1, app: 'nexora', token: 'abc_DEF-123' });
  });
});

describe('isPlausiblePairingToken', () => {
  it('accepts 32-128 url-safe characters only', () => {
    expect(isPlausiblePairingToken('a'.repeat(32))).toBe(true);
    expect(isPlausiblePairingToken('a'.repeat(31))).toBe(false);
    expect(isPlausiblePairingToken('a'.repeat(32) + '/')).toBe(false);
    expect(isPlausiblePairingToken('a'.repeat(129))).toBe(false);
  });
});
