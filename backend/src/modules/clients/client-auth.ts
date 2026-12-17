import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import type { ClientPlatform } from '@prisma/client';
import { sha256 } from '../../common/utils/crypto.util';
import { PrismaService } from '../../prisma/prisma.service';

export const CLIENT_AUTH_KEY = 'clientAuth';

/** Marks a route as authenticated by a paired-client credential instead of a user JWT. */
export const ClientAuth = (): MethodDecorator & ClassDecorator => SetMetadata(CLIENT_AUTH_KEY, true);

export interface AuthClient {
  id: string;
  userId: string;
  name: string;
  platform: ClientPlatform;
}

export const CurrentClient = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthClient => {
  return ctx.switchToHttp().getRequest<{ client: AuthClient }>().client;
});

/**
 * Credential format: `Authorization: Client <clientId>:<secret>`.
 * The secret is compared by SHA-256 hash only; revoked clients and credentials are rejected.
 */
@Injectable()
export class ClientAuthGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<{ headers: Record<string, string | undefined>; client?: AuthClient }>();
    const header = req.headers.authorization ?? '';
    const match = /^Client\s+([0-9a-f-]{36}):([A-Za-z0-9_-]{20,128})$/i.exec(header);
    if (!match) {
      throw new UnauthorizedException('Client credential required');
    }
    const [, clientId, secret] = match;
    const credential = await this.prisma.clientCredential.findUnique({
      where: { secretHash: sha256(secret) },
      include: { client: true },
    });
    if (
      !credential ||
      credential.clientId !== clientId.toLowerCase() ||
      credential.revokedAt !== null ||
      credential.client.revokedAt !== null
    ) {
      throw new UnauthorizedException('Client credential is invalid or revoked');
    }
    await this.prisma.pairedClient.update({
      where: { id: credential.clientId },
      data: { lastSeenAt: new Date() },
    });
    req.client = {
      id: credential.client.id,
      userId: credential.client.userId,
      name: credential.client.name,
      platform: credential.client.platform,
    };
    return true;
  }
}
