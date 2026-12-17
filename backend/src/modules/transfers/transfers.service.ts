import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, TransferFile, TransferSession } from '@prisma/client';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { Env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthClient } from '../clients/client-auth';
import { CreateTransferDto } from './transfers.dto';
import { safeFileName } from './safe-file-name';
import { TransferStorageService } from './transfer-storage.service';
import { acceptsChunks, canTransition, isTerminal, TransferState } from './transfer-state';

const ALL_STATES: TransferState[] = [
  'QUEUED',
  'CONNECTING',
  'TRANSFERRING',
  'VERIFYING',
  'COMPLETED',
  'PAUSED',
  'CANCELLED',
  'FAILED',
  'INTERRUPTED',
];

export const MAX_CHUNK_BYTES = 8 * 1024 * 1024;

type SessionWithFiles = TransferSession & { files: TransferFile[] };

export interface TransferFileDto {
  id: string;
  index: number;
  name: string;
  mimeType: string;
  sizeBytes: string;
  bytesReceived: string;
  sha256: string;
  status: TransferFile['status'];
  completedAt: string | null;
}

export interface TransferSessionDto {
  id: string;
  status: TransferState;
  senderId: string;
  receiverId: string;
  failureReason: string | null;
  totalBytes: string;
  transferredBytes: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  files: TransferFileDto[];
}

@Injectable()
export class TransfersService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Transfers');
  private sweeper?: NodeJS.Timeout;
  /** Serialises uploads per file so offset checks and writes cannot interleave within this process. */
  private readonly fileLocks = new Map<string, Promise<unknown>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogsService,
    private readonly config: ConfigService<Env, true>,
    private readonly storage: TransferStorageService,
  ) {}

  onModuleInit(): void {
    // Sessions whose sender has gone silent are marked INTERRUPTED so they can be resumed.
    this.sweeper = setInterval(() => {
      this.markStale().catch((err: unknown) => this.logger.error(`Stale sweep failed: ${String(err)}`));
    }, 60_000);
    this.sweeper.unref();
  }

  onModuleDestroy(): void {
    if (this.sweeper) clearInterval(this.sweeper);
  }

  async markStale(): Promise<number> {
    const staleSeconds = this.config.getOrThrow<number>('TRANSFER_STALE_SECONDS');
    const cutoff = new Date(Date.now() - staleSeconds * 1000);
    const result = await this.prisma.transferSession.updateMany({
      where: { status: { in: ['TRANSFERRING', 'CONNECTING'] }, updatedAt: { lt: cutoff } },
      data: { status: 'INTERRUPTED' },
    });
    return result.count;
  }

  async create(sender: AuthClient, dto: CreateTransferDto): Promise<TransferSessionDto> {
    if (dto.receiverClientId === sender.id) {
      throw new BadRequestException('Sender and receiver must be different clients');
    }
    const maxFiles = this.config.getOrThrow<number>('TRANSFER_MAX_FILES');
    const maxBytes = this.config.getOrThrow<number>('TRANSFER_MAX_FILE_BYTES');
    if (dto.files.length > maxFiles) {
      throw new BadRequestException(`A transfer may contain at most ${maxFiles} files`);
    }

    const receiver = await this.prisma.pairedClient.findFirst({
      where: { id: dto.receiverClientId, userId: sender.userId, revokedAt: null },
    });
    if (!receiver) {
      throw new NotFoundException('Receiver not found');
    }

    const files = dto.files.map((file, index) => {
      if (file.sizeBytes > maxBytes) {
        throw new BadRequestException(`File ${index + 1} exceeds the ${maxBytes}-byte limit`);
      }
      return {
        index,
        name: safeFileName(file.name),
        mimeType: file.mimeType.toLowerCase(),
        sizeBytes: BigInt(file.sizeBytes),
        sha256: file.sha256.toLowerCase(),
      };
    });

    const session = await this.prisma.transferSession.create({
      data: {
        userId: sender.userId,
        senderId: sender.id,
        receiverId: receiver.id,
        files: { create: files },
      },
      include: { files: { orderBy: { index: 'asc' } } },
    });
    await this.audit.record({
      userId: sender.userId,
      action: 'transfer.created',
      entityType: 'TransferSession',
      entityId: session.id,
      metadata: { files: files.length, totalBytes: files.reduce((n, f) => n + Number(f.sizeBytes), 0) },
    });
    return this.toDto(session);
  }

  async list(client: AuthClient, page: number, limit: number): Promise<{ items: TransferSessionDto[]; total: number; page: number; limit: number }> {
    const where: Prisma.TransferSessionWhereInput = {
      userId: client.userId,
      OR: [{ senderId: client.id }, { receiverId: client.id }],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.transferSession.findMany({
        where,
        include: { files: { orderBy: { index: 'asc' } } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.transferSession.count({ where }),
    ]);
    return { items: rows.map((r) => this.toDto(r)), total, page, limit };
  }

  /**
   * Lists every transfer owned by a user account, across all of that user's paired devices.
   * Scoped by userId only, so another user's sessions can never appear in the result.
   */
  async listForUser(userId: string, page: number, limit: number): Promise<{ items: TransferSessionDto[]; total: number; page: number; limit: number }> {
    const where: Prisma.TransferSessionWhereInput = { userId };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.transferSession.findMany({
        where,
        include: { files: { orderBy: { index: 'asc' } } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.transferSession.count({ where }),
    ]);
    return { items: rows.map((r) => this.toDto(r)), total, page, limit };
  }

  /** Returns one transfer only if it belongs to the user; any other id is reported as not found. */
  async getForUser(userId: string, id: string): Promise<TransferSessionDto> {
    const session = await this.prisma.transferSession.findFirst({
      where: { id, userId },
      include: { files: { orderBy: { index: 'asc' } } },
    });
    if (!session) {
      throw new NotFoundException('Transfer not found');
    }
    return this.toDto(session);
  }

  async get(client: AuthClient, id: string): Promise<TransferSessionDto> {
    return this.toDto(await this.loadParticipant(client, id));
  }

  async connect(client: AuthClient, id: string): Promise<TransferSessionDto> {
    const session = await this.loadParticipant(client, id);
    this.requireSender(client, session);
    return this.toDto(await this.transition(session.id, 'CONNECTING', {}));
  }

  async pause(client: AuthClient, id: string): Promise<TransferSessionDto> {
    const session = await this.loadParticipant(client, id);
    return this.toDto(await this.transition(session.id, 'PAUSED', {}));
  }

  async resume(client: AuthClient, id: string): Promise<TransferSessionDto> {
    const session = await this.loadParticipant(client, id);
    return this.toDto(await this.transition(session.id, 'QUEUED', {}));
  }

  async cancel(client: AuthClient, id: string): Promise<TransferSessionDto> {
    const session = await this.loadParticipant(client, id);
    const updated = await this.transition(session.id, 'CANCELLED', { completedAt: new Date() });
    await this.storage.removeSession(session.id);
    await this.audit.record({ userId: client.userId, action: 'transfer.cancelled', entityType: 'TransferSession', entityId: id });
    return this.toDto(updated);
  }

  /**
   * Accepts one chunk at an exact offset. The offset must equal the server's byte count, which
   * makes retries idempotent and gives resume for free: a client asks for the offset and continues.
   */
  async uploadChunk(
    client: AuthClient,
    sessionId: string,
    fileId: string,
    offset: bigint,
    data: Buffer,
  ): Promise<{ bytesReceived: string; fileStatus: TransferFile['status']; session: TransferSessionDto }> {
    if (data.length === 0 || data.length > MAX_CHUNK_BYTES) {
      throw new BadRequestException(`Chunk must be between 1 and ${MAX_CHUNK_BYTES} bytes`);
    }
    const session = await this.loadParticipant(client, sessionId);
    this.requireSender(client, session);
    if (!acceptsChunks(session.status as TransferState)) {
      throw new ConflictException(`Transfer is ${session.status}; chunks are not accepted`);
    }
    const file = session.files.find((f) => f.id === fileId);
    if (!file) {
      throw new NotFoundException('File not found in this transfer');
    }

    return this.withFileLock(file.id, async () => {
      const current = await this.prisma.transferFile.findUniqueOrThrow({ where: { id: file.id } });
      if (current.status === 'COMPLETED') {
        throw new ConflictException('File is already complete');
      }
      if (offset !== current.bytesReceived) {
        throw new ConflictException(
          `Offset mismatch: server expects ${current.bytesReceived.toString()}, received ${offset.toString()}`,
        );
      }
      const newEnd = current.bytesReceived + BigInt(data.length);
      if (newEnd > current.sizeBytes) {
        throw new BadRequestException('Chunk would exceed the declared file size');
      }

      await this.storage.writeAt(
        this.storage.partPath(session.id, file.id),
        Number(current.bytesReceived),
        data,
      );
      await this.prisma.transferFile.update({
        where: { id: file.id },
        data: { bytesReceived: newEnd, status: 'TRANSFERRING' },
      });
      // Also touches updatedAt, which keeps the stale-session sweeper from firing on active transfers.
      await this.prisma.transferSession.updateMany({
        where: { id: session.id, status: { in: ['QUEUED', 'CONNECTING', 'TRANSFERRING', 'INTERRUPTED'] } },
        data: { status: 'TRANSFERRING' },
      });

      let fileStatus: TransferFile['status'] = 'TRANSFERRING';
      if (newEnd === current.sizeBytes) {
        fileStatus = await this.verifyFile(session.id, file.id, current.sha256);
      }
      const fresh = await this.loadParticipant(client, sessionId);
      return { bytesReceived: newEnd.toString(), fileStatus, session: this.toDto(fresh) };
    });
  }

  /** Current byte count for a file, so a client can resume after a disconnect. */
  async fileOffset(client: AuthClient, sessionId: string, fileId: string): Promise<{ bytesReceived: string; status: TransferFile['status'] }> {
    const session = await this.loadParticipant(client, sessionId);
    const file = session.files.find((f) => f.id === fileId);
    if (!file) {
      throw new NotFoundException('File not found in this transfer');
    }
    return { bytesReceived: file.bytesReceived.toString(), status: file.status };
  }

  /** Returns the on-disk location of a verified file for the receiver to stream. */
  async prepareDownload(
    client: AuthClient,
    sessionId: string,
    fileId: string,
  ): Promise<{ path: string; size: number; name: string; mimeType: string; sha256: string }> {
    const session = await this.loadParticipant(client, sessionId);
    if (session.receiverId !== client.id) {
      throw new ForbiddenException('Only the receiver can download this file');
    }
    const file = session.files.find((f) => f.id === fileId);
    if (!file) {
      throw new NotFoundException('File not found in this transfer');
    }
    if (file.status !== 'COMPLETED') {
      throw new ConflictException('File is not verified yet');
    }
    return {
      path: this.storage.finalPath(session.id, file.id),
      size: Number(file.sizeBytes),
      name: file.name,
      mimeType: file.mimeType,
      sha256: file.sha256,
    };
  }

  // ---- internals ---------------------------------------------------------

  /** Verifies a fully received file by streaming SHA-256 over the partial file, then promotes it. */
  private async verifyFile(sessionId: string, fileId: string, expectedSha: string): Promise<TransferFile['status']> {
    const sessionRow = await this.prisma.transferSession.findUniqueOrThrow({ where: { id: sessionId } });
    const others = await this.prisma.transferFile.count({
      where: { sessionId, id: { not: fileId }, status: { not: 'COMPLETED' } },
    });
    if (others === 0) {
      await this.transition(sessionId, 'VERIFYING', {}, sessionRow.status as TransferState);
    }

    const actual = await this.storage.sha256File(this.storage.partPath(sessionId, fileId));
    if (actual !== expectedSha) {
      await this.prisma.transferFile.update({ where: { id: fileId }, data: { status: 'FAILED' } });
      await this.storage.removeFile(this.storage.partPath(sessionId, fileId));
      await this.prisma.transferSession.update({
        where: { id: sessionId },
        data: { status: 'FAILED', failureReason: 'Checksum mismatch', completedAt: new Date() },
      });
      await this.audit.record({ action: 'transfer.failed', entityType: 'TransferSession', entityId: sessionId, metadata: { reason: 'checksum' } });
      return 'FAILED';
    }

    await this.storage.promote(this.storage.partPath(sessionId, fileId), this.storage.finalPath(sessionId, fileId));
    await this.prisma.transferFile.update({
      where: { id: fileId },
      data: { status: 'COMPLETED', completedAt: new Date() },
    });
    if (others === 0) {
      await this.prisma.transferSession.update({
        where: { id: sessionId },
        data: { status: 'COMPLETED', completedAt: new Date() },
      });
      await this.audit.record({ action: 'transfer.completed', entityType: 'TransferSession', entityId: sessionId });
    }
    return 'COMPLETED';
  }

  /**
   * Moves a session to `to` only if the state-machine allows it and the stored state is still a
   * valid source. The conditional update makes concurrent requests safe.
   */
  private async transition(
    sessionId: string,
    to: TransferState,
    extra: Prisma.TransferSessionUpdateInput,
    knownFrom?: TransferState,
  ): Promise<SessionWithFiles> {
    const fromStates = knownFrom ? [knownFrom] : ALL_STATES.filter((s) => canTransition(s, to));
    if (fromStates.length === 0) {
      throw new ConflictException(`No transfer state can move to ${to}`);
    }
    const result = await this.prisma.transferSession.updateMany({
      where: { id: sessionId, status: { in: fromStates } },
      data: { status: to, ...extra },
    });
    if (result.count === 0) {
      const current = await this.prisma.transferSession.findUnique({ where: { id: sessionId }, select: { status: true } });
      if (current && isTerminal(current.status as TransferState)) {
        throw new ConflictException(`Transfer is ${current.status}`);
      }
      throw new ConflictException(`Transfer cannot move to ${to} from ${current?.status ?? 'unknown'}`);
    }
    return this.prisma.transferSession.findUniqueOrThrow({
      where: { id: sessionId },
      include: { files: { orderBy: { index: 'asc' } } },
    });
  }

  /** Loads a session only if the client is its sender or receiver and belongs to the same user. */
  private async loadParticipant(client: AuthClient, id: string): Promise<SessionWithFiles> {
    const session = await this.prisma.transferSession.findFirst({
      where: {
        id,
        userId: client.userId,
        OR: [{ senderId: client.id }, { receiverId: client.id }],
      },
      include: { files: { orderBy: { index: 'asc' } } },
    });
    if (!session) {
      throw new NotFoundException('Transfer not found');
    }
    return session;
  }

  private requireSender(client: AuthClient, session: TransferSession): void {
    if (session.senderId !== client.id) {
      throw new ForbiddenException('Only the sender can perform this action');
    }
  }

  private async withFileLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.fileLocks.get(key) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(fn);
    const tail = run.catch(() => undefined);
    this.fileLocks.set(key, tail);
    try {
      return await run;
    } finally {
      if (this.fileLocks.get(key) === tail) this.fileLocks.delete(key);
    }
  }

  toDto(session: SessionWithFiles): TransferSessionDto {
    const files = session.files.map((f) => ({
      id: f.id,
      index: f.index,
      name: f.name,
      mimeType: f.mimeType,
      sizeBytes: f.sizeBytes.toString(),
      bytesReceived: f.bytesReceived.toString(),
      sha256: f.sha256,
      status: f.status,
      completedAt: f.completedAt?.toISOString() ?? null,
    }));
    const totalBytes = session.files.reduce((n, f) => n + f.sizeBytes, 0n);
    const transferredBytes = session.files.reduce((n, f) => n + f.bytesReceived, 0n);
    return {
      id: session.id,
      status: session.status as TransferState,
      senderId: session.senderId,
      receiverId: session.receiverId,
      failureReason: session.failureReason,
      totalBytes: totalBytes.toString(),
      transferredBytes: transferredBytes.toString(),
      createdAt: session.createdAt.toISOString(),
      updatedAt: session.updatedAt.toISOString(),
      completedAt: session.completedAt?.toISOString() ?? null,
      files,
    };
  }
}
