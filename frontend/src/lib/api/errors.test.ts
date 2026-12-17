import { describe, expect, it } from 'vitest';
import { ApiError, apiErrorFromResponse, kindForStatus, networkError, parseFieldErrors } from './errors';

describe('kindForStatus', () => {
  it.each([
    [400, 'validation'],
    [401, 'unauthorized'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [409, 'conflict'],
    [429, 'rate_limited'],
    [500, 'server'],
    [503, 'server'],
    [418, 'unknown'],
  ] as const)('maps HTTP %i to %s', (status, kind) => {
    expect(kindForStatus(status)).toBe(kind);
  });
});

describe('apiErrorFromResponse', () => {
  it('keeps the server message for client errors', () => {
    const error = apiErrorFromResponse(401, { statusCode: 401, message: 'Invalid email or password', error: 'Unauthorized' });
    expect(error).toBeInstanceOf(ApiError);
    expect(error.kind).toBe('unauthorized');
    expect(error.status).toBe(401);
    expect(error.message).toBe('Invalid email or password');
  });

  it('turns class-validator message arrays into per-field errors', () => {
    const error = apiErrorFromResponse(400, {
      statusCode: 400,
      message: ['email must be an email', 'password must contain at least one letter and one digit', 'password must be longer than or equal to 10 characters'],
      error: 'Bad Request',
    });
    expect(error.kind).toBe('validation');
    expect(error.fieldErrors.email).toBe('email must be an email');
    expect(error.fieldErrors.password).toBe('password must contain at least one letter and one digit');
    expect(error.message).toContain('email must be an email');
  });

  it('accepts a BFF-style fieldErrors object', () => {
    const error = apiErrorFromResponse(400, { statusCode: 400, message: 'Some of the information is invalid.', fieldErrors: { email: 'Enter a valid email address.' } });
    expect(error.fieldErrors).toEqual({ email: 'Enter a valid email address.' });
    expect(error.message).toBe('Some of the information is invalid.');
  });

  it('uses friendly copy for server errors and hides the raw body', () => {
    const error = apiErrorFromResponse(500, { statusCode: 500, message: 'PrismaClientKnownRequestError: secret detail' });
    expect(error.kind).toBe('server');
    expect(error.message).not.toContain('Prisma');
    expect(error.message).toMatch(/server returned an error/i);
  });

  it('uses friendly copy when the body is not JSON or is missing', () => {
    expect(apiErrorFromResponse(404, undefined).message).toBe('That item could not be found.');
    expect(apiErrorFromResponse(403, '<html>').message).toBe('You do not have permission to do that.');
  });

  it('treats an empty message string as missing', () => {
    expect(apiErrorFromResponse(409, { message: '   ' }).message).toBe('That conflicts with existing data.');
  });
});

describe('networkError', () => {
  it('is kind network with no status and names the backend in its message', () => {
    const error = networkError();
    expect(error.kind).toBe('network');
    expect(error.status).toBeNull();
    expect(error.message).toMatch(/cannot reach the nexora api/i);
  });
});

describe('parseFieldErrors', () => {
  it('keeps only the first message per field and ignores messages without a field prefix', () => {
    expect(parseFieldErrors(['email must be an email', 'email must not be empty', 'Something general'])).toEqual({
      email: 'email must be an email',
    });
  });
});
