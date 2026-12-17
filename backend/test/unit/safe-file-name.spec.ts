import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import * as path from 'path';
import { BadRequestException } from '@nestjs/common';
import { safeFileName } from '../../src/modules/transfers/safe-file-name';

// Shared with the desktop Rust tests: see docs/security/filename-policy.md.
// npm runs tests from the backend/ folder, so the repo root is one level up from here.
const vectorsPath = path.resolve(process.cwd(), '..', 'packages/shared-types/test-vectors/filenames.json');

function run(input: string): string | null {
  try {
    return safeFileName(input);
  } catch (err) {
    assert.ok(err instanceof BadRequestException, 'rejections must be BadRequestException');
    return null;
  }
}

describe('safeFileName shared vectors', () => {
  const doc = JSON.parse(readFileSync(vectorsPath, 'utf8')) as { vectors: Array<{ input: string; expected: string | null }> };

  it('loads the full shared vector set', () => {
    assert.ok(doc.vectors.length >= 20);
  });

  for (const v of doc.vectors) {
    it(`maps ${JSON.stringify(v.input.slice(0, 40))} -> ${v.expected === null ? 'rejected' : JSON.stringify(v.expected.slice(0, 40))}`, () => {
      assert.equal(run(v.input), v.expected);
    });
  }
});

describe('safeFileName policy details', () => {
  it('never returns a name that contains a path separator', () => {
    for (const input of ['a/b.txt', 'a\\b.txt', '/etc/x', 'C:\\x\\y.bin']) {
      const out = run(input);
      if (out !== null) assert.ok(!/[\\/]/.test(out), `${input} -> ${out}`);
    }
  });

  it('caps UTF-8 length at 255 bytes', () => {
    const out = safeFileName('é'.repeat(200) + '.pdf');
    assert.ok(Buffer.byteLength(out, 'utf8') <= 255);
    assert.ok(out.endsWith('.pdf'));
  });
});
