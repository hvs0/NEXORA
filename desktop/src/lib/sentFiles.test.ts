import { describe, expect, it } from 'vitest';
import { lookupSentFile, rememberSentFiles, type Storage } from './sentFiles';

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
}

describe('sent file references', () => {
  it('remembers and looks up paths by file id, merging across calls', () => {
    const s = memoryStorage();
    rememberSentFiles(s, { f1: { path: 'C:\\a.bin', size: 10 } });
    rememberSentFiles(s, { f2: { path: 'C:\\b.bin', size: 20 } });
    expect(lookupSentFile(s, 'f1')).toEqual({ path: 'C:\\a.bin', size: 10 });
    expect(lookupSentFile(s, 'f2')?.size).toBe(20);
    expect(lookupSentFile(s, 'missing')).toBeUndefined();
  });
  it('survives corrupt stored JSON', () => {
    const s = memoryStorage();
    s.setItem('nexora.sentFiles.v1', '{not json');
    expect(lookupSentFile(s, 'x')).toBeUndefined();
    rememberSentFiles(s, { x: { path: 'p', size: 1 } });
    expect(lookupSentFile(s, 'x')?.path).toBe('p');
  });
});
