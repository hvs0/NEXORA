import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import { createReadStream } from 'fs';
import { mkdir, open, rename, rm } from 'fs/promises';
import * as path from 'path';
import { Env } from '../../config/env';

/**
 * Disk storage for transfer content. Paths are derived only from UUIDs, so no
 * client-supplied name can reach the filesystem (path traversal is impossible here).
 */
@Injectable()
export class TransferStorageService {
  private readonly root: string;

  constructor(config: ConfigService<Env, true>) {
    this.root = path.resolve(config.getOrThrow<string>('TRANSFER_STORAGE_DIR'));
  }

  private sessionDir(sessionId: string): string {
    if (!/^[0-9a-f-]{36}$/i.test(sessionId)) {
      throw new Error('Invalid session id');
    }
    return path.join(this.root, sessionId);
  }

  partPath(sessionId: string, fileId: string): string {
    return path.join(this.sessionDir(sessionId), `${fileId}.part`);
  }

  finalPath(sessionId: string, fileId: string): string {
    return path.join(this.sessionDir(sessionId), `${fileId}.bin`);
  }

  /** Writes a chunk at an exact byte offset. Offset 0 truncates any stale partial file. */
  async writeAt(file: string, position: number, data: Buffer): Promise<void> {
    await mkdir(path.dirname(file), { recursive: true });
    const handle = await open(file, position === 0 ? 'w' : 'r+');
    try {
      await handle.write(data, 0, data.length, position);
    } finally {
      await handle.close();
    }
  }

  /** Streams a file through SHA-256; memory use is constant regardless of file size. */
  async sha256File(file: string): Promise<string> {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) {
      hash.update(chunk as Buffer);
    }
    return hash.digest('hex');
  }

  async promote(partFile: string, finalFile: string): Promise<void> {
    await rename(partFile, finalFile);
  }

  async removeFile(file: string): Promise<void> {
    await rm(file, { force: true });
  }

  async removeSession(sessionId: string): Promise<void> {
    await rm(this.sessionDir(sessionId), { recursive: true, force: true });
  }
}
