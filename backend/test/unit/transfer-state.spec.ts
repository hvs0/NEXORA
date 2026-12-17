import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { acceptsChunks, assertTransition, canTransition, isTerminal } from '../../src/modules/transfers/transfer-state';

describe('transfer state machine', () => {
  it('allows the happy path QUEUED -> CONNECTING -> TRANSFERRING -> VERIFYING -> COMPLETED', () => {
    assert.equal(canTransition('QUEUED', 'CONNECTING'), true);
    assert.equal(canTransition('CONNECTING', 'TRANSFERRING'), true);
    assert.equal(canTransition('TRANSFERRING', 'VERIFYING'), true);
    assert.equal(canTransition('VERIFYING', 'COMPLETED'), true);
  });

  it('rejects skipping verification', () => {
    assert.equal(canTransition('TRANSFERRING', 'COMPLETED'), false);
  });

  it('treats terminal states as final', () => {
    for (const s of ['COMPLETED', 'CANCELLED', 'FAILED'] as const) {
      assert.equal(isTerminal(s), true);
      assert.equal(canTransition(s, 'QUEUED'), false);
    }
  });

  it('resumes only from paused or interrupted', () => {
    assert.equal(canTransition('PAUSED', 'QUEUED'), true);
    assert.equal(canTransition('INTERRUPTED', 'QUEUED'), true);
    assert.equal(canTransition('TRANSFERRING', 'QUEUED'), false);
  });

  it('throws a conflict for illegal moves', () => {
    assert.throws(() => assertTransition('COMPLETED', 'PAUSED'), /Transfer cannot move from COMPLETED to PAUSED/);
  });

  it('accepts chunks only while actively moving data', () => {
    assert.equal(acceptsChunks('TRANSFERRING'), true);
    assert.equal(acceptsChunks('INTERRUPTED'), true);
    assert.equal(acceptsChunks('PAUSED'), false);
    assert.equal(acceptsChunks('CANCELLED'), false);
    assert.equal(acceptsChunks('VERIFYING'), false);
  });
});
