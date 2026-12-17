import { describe, expect, it } from 'vitest';
import { ApiError, messageFromBody, unwrap } from './api';

describe('backend error messages', () => {
  it('uses the string message from NestJS errors', () => {
    expect(messageFromBody(400, { message: 'Invalid or expired pairing token' })).toBe('Invalid or expired pairing token');
  });
  it('joins validation arrays', () => {
    expect(messageFromBody(400, { message: ['a must be int', 'b is required'] })).toBe('a must be int; b is required');
  });
  it('falls back to status text', () => {
    expect(messageFromBody(500, null)).toBe('Request failed (500)');
  });
  it('unwrap returns body on 2xx and throws ApiError otherwise', () => {
    expect(unwrap<{ ok: boolean }>({ status: 200, body: { ok: true } })).toEqual({ ok: true });
    expect(() => unwrap({ status: 409, body: { message: 'Transfer is PAUSED' } })).toThrow(ApiError);
  });
});
