import { ConflictException, Injectable, Logger, UnauthorizedException, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { OneTimeTokenType, Prisma, Role, User } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { randomUUID } from 'crypto';
import type { AuthSession, PublicUser } from '@nexora/shared-types';
import { Env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { randomToken, sha256 } from '../../common/utils/crypto.util';
import { UsersService } from '../users/users.service';
import { MailService } from '../mail/mail.service';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { ForgotPasswordDto, LoginDto, RegisterDto } from './dto/auth.dto';

const BCRYPT_ROUNDS = 12;
const ONE_TIME_TOKEN_TTL_MS: Record<OneTimeTokenType, number> = {
  EMAIL_VERIFICATION: 24 * 60 * 60 * 1000,
  PASSWORD_RESET: 30 * 60 * 1000,
};

export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    emailVerified: user.emailVerifiedAt !== null,
    createdAt: user.createdAt.toISOString(),
  };
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private dummyHash?: Promise<string>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Env, true>,
    private readonly mail: MailService,
    private readonly audit: AuditLogsService,
  ) {}

  async register(dto: RegisterDto): Promise<AuthSession> {
    const email = dto.email.toLowerCase();
    if (await this.users.findByEmail(email)) {
      throw new ConflictException('An account with this email already exists');
    }
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    const user = await this.users.create({ email, passwordHash, displayName: dto.displayName.trim() });
    await this.audit.record({ userId: user.id, action: 'USER_REGISTERED', entityType: 'user', entityId: user.id });
    await this.createOneTimeToken(user, 'EMAIL_VERIFICATION');
    return this.issueSession(user, randomUUID());
  }

  async login(dto: LoginDto): Promise<AuthSession> {
    const user = await this.users.findByEmail(dto.email.toLowerCase());
    // Compare against a dummy hash for unknown emails so response timing does not reveal account existence.
    const passwordMatches = await bcrypt.compare(dto.password, user?.passwordHash ?? (await this.getDummyHash()));
    if (!user || !passwordMatches) {
      await this.audit.record({ userId: user?.id ?? null, action: 'LOGIN_FAILED', entityType: 'user', entityId: user?.id ?? null });
      throw new UnauthorizedException('Invalid email or password');
    }
    await this.audit.record({ userId: user.id, action: 'LOGIN_SUCCEEDED', entityType: 'user', entityId: user.id });
    return this.issueSession(user, randomUUID());
  }

  /**
   * Rotates the refresh token. Each token is single-use: presenting an already-rotated token
   * revokes the whole token family, which protects against stolen refresh tokens.
   */
  async refresh(refreshToken: string): Promise<AuthSession> {
    const record = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(refreshToken) },
      include: { user: true },
    });
    if (!record) {
      throw new UnauthorizedException('Invalid refresh token');
    }
    if (record.revokedAt) {
      await this.revokeFamily(record.familyId);
      await this.audit.record({
        userId: record.userId,
        action: 'REFRESH_TOKEN_REUSE_DETECTED',
        entityType: 'session',
        entityId: record.familyId,
      });
      throw new UnauthorizedException('Session revoked after refresh token reuse');
    }
    if (record.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException('Refresh token expired');
    }

    const nextToken = randomToken();
    const nextId = randomUUID();
    const rotated = await this.prisma.$transaction(async (tx) => {
      const consumed = await tx.refreshToken.updateMany({
        where: { id: record.id, revokedAt: null },
        data: { revokedAt: new Date(), replacedByTokenId: nextId },
      });
      if (consumed.count !== 1) {
        return false;
      }
      await tx.refreshToken.create({
        data: {
          id: nextId,
          userId: record.userId,
          familyId: record.familyId,
          tokenHash: sha256(nextToken),
          expiresAt: record.expiresAt,
        },
      });
      return true;
    });
    if (!rotated) {
      await this.revokeFamily(record.familyId);
      throw new UnauthorizedException('Session revoked after refresh token reuse');
    }
    return this.buildSession(record.user, nextToken);
  }

  async logout(refreshToken: string): Promise<void> {
    const record = await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha256(refreshToken) } });
    if (record) {
      await this.revokeFamily(record.familyId);
      await this.audit.record({ userId: record.userId, action: 'LOGOUT', entityType: 'session', entityId: record.familyId });
    }
  }

  async me(userId: string): Promise<PublicUser> {
    const user = await this.users.findById(userId);
    if (!user) {
      throw new UnauthorizedException('Account no longer exists');
    }
    return toPublicUser(user);
  }

  async requestPasswordReset(dto: ForgotPasswordDto): Promise<void> {
    const user = await this.users.findByEmail(dto.email.toLowerCase());
    if (!user) {
      return;
    }
    await this.createOneTimeToken(user, 'PASSWORD_RESET');
  }

  async resetPassword(token: string, password: string): Promise<void> {
    const record = await this.findUsableOneTimeToken(token, 'PASSWORD_RESET');
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    await this.prisma.$transaction(async (tx) => {
      const consumed = await tx.oneTimeToken.updateMany({
        where: { id: record.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (consumed.count !== 1) {
        throw new BadRequestException('Reset link has already been used');
      }
      await tx.user.update({ where: { id: record.userId }, data: { passwordHash } });
      await tx.refreshToken.updateMany({ where: { userId: record.userId, revokedAt: null }, data: { revokedAt: new Date() } });
    });
    await this.audit.record({ userId: record.userId, action: 'PASSWORD_RESET', entityType: 'user', entityId: record.userId });
  }

  async verifyEmail(token: string): Promise<void> {
    const record = await this.findUsableOneTimeToken(token, 'EMAIL_VERIFICATION');
    await this.prisma.$transaction([
      this.prisma.oneTimeToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
      this.prisma.user.update({ where: { id: record.userId }, data: { emailVerifiedAt: new Date() } }),
    ]);
    await this.audit.record({ userId: record.userId, action: 'EMAIL_VERIFIED', entityType: 'user', entityId: record.userId });
  }

  async resendVerification(userId: string): Promise<void> {
    const user = await this.users.findById(userId);
    if (user && !user.emailVerifiedAt) {
      await this.createOneTimeToken(user, 'EMAIL_VERIFICATION');
    }
  }

  private async issueSession(user: User, familyId: string): Promise<AuthSession> {
    const refreshToken = randomToken();
    const expiresAt = new Date(Date.now() + this.config.get('REFRESH_TOKEN_TTL_DAYS', { infer: true }) * 86_400_000);
    await this.prisma.refreshToken.create({
      data: { userId: user.id, familyId, tokenHash: sha256(refreshToken), expiresAt },
    });
    return this.buildSession(user, refreshToken);
  }

  private async buildSession(user: User, refreshToken: string): Promise<AuthSession> {
    const accessTokenExpiresIn = this.config.get('ACCESS_TOKEN_TTL_SECONDS', { infer: true });
    const accessToken = await this.jwt.signAsync({ sub: user.id, email: user.email, role: user.role as Role });
    return { accessToken, refreshToken, accessTokenExpiresIn, user: toPublicUser(user) };
  }

  private revokeFamily(familyId: string): Promise<Prisma.BatchPayload> {
    return this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private async createOneTimeToken(user: User, type: OneTimeTokenType): Promise<void> {
    const token = randomToken();
    await this.prisma.oneTimeToken.create({
      data: {
        userId: user.id,
        type,
        tokenHash: sha256(token),
        expiresAt: new Date(Date.now() + ONE_TIME_TOKEN_TTL_MS[type]),
      },
    });
    const appUrl = this.config.get('APP_PUBLIC_URL', { infer: true });
    const isReset = type === 'PASSWORD_RESET';
    const path = isReset ? '/reset-password' : '/verify-email';
    await this.mail.send({
      to: user.email,
      subject: isReset ? 'Reset your NEXORA password' : 'Verify your NEXORA email',
      text: `${isReset ? 'Reset your password' : 'Verify your email'} using this link (single use):\n${appUrl}${path}?token=${token}`,
    });
  }

  private async findUsableOneTimeToken(token: string, type: OneTimeTokenType) {
    const record = await this.prisma.oneTimeToken.findUnique({ where: { tokenHash: sha256(token) } });
    if (!record || record.type !== type || record.usedAt || record.expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException('This link is invalid or has expired');
    }
    return record;
  }

  private getDummyHash(): Promise<string> {
    this.dummyHash ??= bcrypt.hash(randomToken(), BCRYPT_ROUNDS);
    return this.dummyHash;
  }
}
