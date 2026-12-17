import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { ClientPlatform, PairedClient } from '@prisma/client';
import { randomToken, sha256 } from '../../common/utils/crypto.util';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ConfigService } from '@nestjs/config';
import { Env } from '../../config/env';
import { TERMINAL_STATES } from '../transfers/transfer-state';
import { TransferStorageService } from '../transfers/transfer-storage.service';

export interface PairingTokenResult {
  token: string;
  expiresAt: string;
  payload: string;
}

export interface PairedClientView {
  id: string;
  name: string;
  platform: ClientPlatform;
  lastSeenAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

@Injectable()
export class PairingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogsService,
    private readonly config: ConfigService<Env, true>,
    private readonly storage: TransferStorageService,
  ) {}

  /** Creates a single-use pairing token. Only its hash is stored; the plain token is returned once. */
  async createPairingToken(userId: string): Promise<PairingTokenResult> {
    const ttl = this.config.getOrThrow<number>('PAIRING_TOKEN_TTL_SECONDS');
    const token = randomToken(32);
    const expiresAt = new Date(Date.now() + ttl * 1000);
    await this.prisma.pairingToken.create({
      data: { userId, tokenHash: sha256(token), expiresAt },
    });
    await this.audit.record({ userId, action: 'pairing.token_created', entityType: 'PairingToken' });
    return {
      token,
      expiresAt: expiresAt.toISOString(),
      // Versioned payload encoded into the QR code. Clients parse this, never a URL.
      payload: JSON.stringify({ v: 1, app: 'nexora', token }),
    };
  }

  /**
   * Consumes a pairing token and registers the new client. The token is claimed with a
   * conditional update so two concurrent scans cannot both succeed.
   */
  async completePairing(
    input: { token: string; name: string; platform: ClientPlatform },
  ): Promise<{ clientId: string; userId: string; credential: string; platform: ClientPlatform; name: string }> {
    const tokenHash = sha256(input.token);
    const now = new Date();

    const result = await this.prisma.$transaction(async (tx) => {
      const pairingToken = await tx.pairingToken.findUnique({ where: { tokenHash } });
      if (!pairingToken) {
        throw new BadRequestException('Invalid or expired pairing token');
      }
      const claimed = await tx.pairingToken.updateMany({
        where: { id: pairingToken.id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (claimed.count !== 1) {
        throw new BadRequestException('Invalid or expired pairing token');
      }
      const secret = randomToken(32);
      const client = await tx.pairedClient.create({
        data: { userId: pairingToken.userId, name: input.name, platform: input.platform },
      });
      await tx.clientCredential.create({
        data: { clientId: client.id, secretHash: sha256(secret) },
      });
      return { client, secret };
    });

    await this.audit.record({
      userId: result.client.userId,
      action: 'pairing.completed',
      entityType: 'PairedClient',
      entityId: result.client.id,
      metadata: { platform: input.platform },
    });
    return {
      clientId: result.client.id,
      userId: result.client.userId,
      // Format used by ClientAuthGuard. Shown once, then never retrievable.
      credential: `${result.client.id}:${result.secret}`,
      platform: result.client.platform,
      name: result.client.name,
    };
  }

  async listClients(userId: string): Promise<PairedClientView[]> {
    const clients = await this.prisma.pairedClient.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
    return clients.map((c) => this.view(c));
  }

  /**
   * Revokes a client: all its credentials are disabled and any active transfer it takes part in is cancelled.
   * Ownership is enforced by filtering on userId; a foreign id returns 404, not 403, to avoid leaking existence.
   */
  async revokeClient(userId: string, clientId: string): Promise<PairedClientView> {
    const client = await this.prisma.pairedClient.findFirst({ where: { id: clientId, userId } });
    if (!client) {
      throw new NotFoundException('Client not found');
    }
    if (client.revokedAt) {
      return this.view(client);
    }
    const now = new Date();
    const activeSessions = await this.prisma.transferSession.findMany({
      where: {
        userId,
        OR: [{ senderId: clientId }, { receiverId: clientId }],
        status: { notIn: [...TERMINAL_STATES] },
      },
      select: { id: true },
    });
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.clientCredential.updateMany({
        where: { clientId, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.transferSession.updateMany({
        where: { id: { in: activeSessions.map((s) => s.id) } },
        data: { status: 'CANCELLED', completedAt: now, failureReason: 'Client revoked' },
      });
      return tx.pairedClient.update({ where: { id: clientId }, data: { revokedAt: now } });
    });
    for (const s of activeSessions) {
      await this.storage.removeSession(s.id);
    }
    await this.audit.record({
      userId,
      action: 'pairing.client_revoked',
      entityType: 'PairedClient',
      entityId: clientId,
      metadata: { cancelledTransfers: activeSessions.length },
    });
    return this.view(updated);
  }

  private view(c: PairedClient): PairedClientView {
    return {
      id: c.id,
      name: c.name,
      platform: c.platform,
      lastSeenAt: c.lastSeenAt?.toISOString() ?? null,
      revokedAt: c.revokedAt?.toISOString() ?? null,
      createdAt: c.createdAt.toISOString(),
    };
  }
}
