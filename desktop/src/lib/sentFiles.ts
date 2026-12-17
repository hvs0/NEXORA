// Remembers which local path each sent file came from, so a paused upload can resume after a restart.
// Only paths and sizes are stored; no secrets.

export interface SentFileRef {
  path: string;
  size: number;
}

export interface Storage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const KEY = 'nexora.sentFiles.v1';

type Map = Record<string, SentFileRef>;

function read(storage: Storage): Map {
  try {
    const raw = storage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Map) : {};
  } catch {
    return {};
  }
}

export function rememberSentFiles(storage: Storage, entries: Record<string, SentFileRef>): void {
  storage.setItem(KEY, JSON.stringify({ ...read(storage), ...entries }));
}

export function lookupSentFile(storage: Storage, fileId: string): SentFileRef | undefined {
  return read(storage)[fileId];
}
