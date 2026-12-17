import { describe, expect, it } from 'vitest';
import { loginSchema, parseLimitParam, parsePageParam, passwordSchema, registerSchema, zodFieldErrors } from './schemas';

describe('registerSchema', () => {
  const valid = { displayName: '  Ada  ', email: '  Ada@Example.COM ', password: 'correct-horse1' };

  it('accepts a valid registration and normalises name and email', () => {
    const result = registerSchema.safeParse(valid);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.displayName).toBe('Ada');
      expect(result.data.email).toBe('ada@example.com');
    }
  });

  it('rejects a display name shorter than 2 characters after trimming', () => {
    const result = registerSchema.safeParse({ ...valid, displayName: ' A ' });
    expect(result.success).toBe(false);
    if (!result.success) expect(zodFieldErrors(result.error).displayName).toMatch(/at least 2/);
  });

  it('rejects an invalid email address', () => {
    const result = registerSchema.safeParse({ ...valid, email: 'not-an-email' });
    expect(result.success).toBe(false);
    if (!result.success) expect(zodFieldErrors(result.error).email).toMatch(/valid email/);
  });

  it('rejects a password shorter than 10 characters', () => {
    const result = registerSchema.safeParse({ ...valid, password: 'abc123' });
    expect(result.success).toBe(false);
    if (!result.success) expect(zodFieldErrors(result.error).password).toMatch(/at least 10/);
  });

  it('rejects a password with no digit, matching the backend rule', () => {
    const result = registerSchema.safeParse({ ...valid, password: 'onlyletters' });
    expect(result.success).toBe(false);
    if (!result.success) expect(zodFieldErrors(result.error).password).toMatch(/digit/);
  });

  it('rejects a password with no letter', () => {
    expect(passwordSchema.safeParse('1234567890').success).toBe(false);
  });

  it('accepts exactly 10 characters containing a letter and a digit', () => {
    expect(passwordSchema.safeParse('abcdefghi1').success).toBe(true);
  });

  it('rejects a password longer than 128 characters', () => {
    expect(passwordSchema.safeParse(`a1${'x'.repeat(127)}`).success).toBe(false);
  });
});

describe('loginSchema', () => {
  it('normalises the email and requires a password', () => {
    const ok = loginSchema.safeParse({ email: ' USER@EXAMPLE.COM ', password: 'x' });
    expect(ok.success).toBe(true);
    if (ok.success) expect(ok.data.email).toBe('user@example.com');
    expect(loginSchema.safeParse({ email: 'user@example.com', password: '' }).success).toBe(false);
  });
});

describe('pagination parsing', () => {
  it('falls back to page 1 for missing, zero, negative or fractional values', () => {
    expect(parsePageParam(null)).toBe(1);
    expect(parsePageParam('0')).toBe(1);
    expect(parsePageParam('-3')).toBe(1);
    expect(parsePageParam('2.5')).toBe(1);
    expect(parsePageParam('abc')).toBe(1);
    expect(parsePageParam('4')).toBe(4);
  });

  it('caps limit to the backend maximum of 100 and falls back to the default', () => {
    expect(parseLimitParam(null)).toBe(20);
    expect(parseLimitParam('101')).toBe(20);
    expect(parseLimitParam('100')).toBe(100);
    expect(parseLimitParam('0')).toBe(20);
  });
});
