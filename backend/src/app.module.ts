import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import helmet from 'helmet';
import { validateEnv } from './config/env';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './modules/auth/auth.module';
import { JwtAuthGuard } from './modules/auth/jwt-auth.guard';
import { RolesGuard } from './modules/auth/roles.guard';
import { UsersModule } from './modules/users/users.module';
import { MailModule } from './modules/mail/mail.module';
import { AuditLogsModule } from './modules/audit-logs/audit-logs.module';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { DevicesModule } from './modules/devices/devices.module';
import { TelemetryModule } from './modules/telemetry/telemetry.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { HealthCheckModule } from './modules/health-check/health-check.module';
import { PairingModule } from './modules/pairing/pairing.module';
import { TransfersModule } from './modules/transfers/transfers.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, cache: true, validate: validateEnv }),
    // RATE_LIMIT_ENABLED=false disables throttling (used only by the e2e suite, which runs every
    // test from one IP). Production and development keep throttling on by default.
    ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ttl: 60_000, limit: 300 }],
      skipIf: () => process.env.RATE_LIMIT_ENABLED === 'false',
    }),
    PrismaModule,
    MailModule,
    AuditLogsModule,
    RealtimeModule,
    UsersModule,
    AuthModule,
    DevicesModule,
    TelemetryModule,
    NotificationsModule,
    PairingModule,
    TransfersModule,
    HealthCheckModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(helmet()).forRoutes('*');
  }
}
