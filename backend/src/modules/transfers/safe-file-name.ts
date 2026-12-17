import { BadRequestException } from '@nestjs/common';

/**
 * Implements docs/security/filename-policy.md. The desktop implementation must match it exactly;
 * both are checked against packages/shared-types/test-vectors/filenames.json.
 */
const MAX_NAME_BYTES = 255;
const MAX_INPUT_LENGTH = 4096;
const FORBIDDEN_CHARS = /[<>"|?*]/g;
const CONTROL_OR_COLON = /[:\u0000-\u001f\u007f]/;
const RESERVED_BASE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function safeFileName(raw: string): string {
  if (typeof raw !== 'string') {
    throw new BadRequestException('File name is required');
  }
  const input = raw.trim();
  if (input.length === 0) {
    throw new BadRequestException('File name is required');
  }
  if (input.length > MAX_INPUT_LENGTH || CONTROL_OR_COLON.test(input)) {
    throw new BadRequestException('File name is not allowed');
  }

  const leaf = input.split(/[\\/]/).pop() ?? '';
  let name = leaf.replace(FORBIDDEN_CHARS, '_').replace(/[. ]+$/, '');
  if (name === '' || name === '.' || name === '..') {
    throw new BadRequestException('File name is not allowed');
  }

  const base = name.split('.')[0];
  if (RESERVED_BASE.test(base)) {
    name = `_${name}`;
  }

  return capBytes(name, MAX_NAME_BYTES);
}

/** Cuts the stem (never the extension) so the UTF-8 length is at most `max` bytes. */
function capBytes(name: string, max: number): string {
  if (Buffer.byteLength(name, 'utf8') <= max) {
    return name;
  }
  const dot = name.lastIndexOf('.');
  const hasExt = dot > 0;
  const ext = hasExt ? name.slice(dot) : '';
  const stem = hasExt ? name.slice(0, dot) : name;
  const budget = max - Buffer.byteLength(ext, 'utf8');
  let out = '';
  let used = 0;
  for (const ch of stem) {
    const size = Buffer.byteLength(ch, 'utf8');
    if (used + size > budget) break;
    out += ch;
    used += size;
  }
  return out + ext;
}
