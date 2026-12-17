import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { OnGatewayConnection, OnGatewayInit, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Namespace, Server, Socket } from 'socket.io';
import { corsOrigins, Env } from '../../config/env';
import { AccessTokenPayload } from '../auth/jwt.strategy';
import { RealtimeService, userRoom } from './realtime.service';

@WebSocketGateway({ namespace: '/realtime', cors: { credentials: true } })
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger('Realtime');

  constructor(
    private readonly realtime: RealtimeService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  afterInit(namespace: Namespace): void {
    // With @WebSocketGateway({ namespace }) Nest passes the namespace; the root Socket.IO server is `namespace.server`.
    const io: Server = namespace.server;
    this.realtime.attach(io);
    io.engine.opts.cors = {
      origin: corsOrigins(this.config.getOrThrow<string>('CORS_ORIGINS')),
      credentials: true,
    };
  }

  async handleConnection(client: Socket): Promise<void> {
    const token = typeof client.handshake.auth?.token === 'string' ? client.handshake.auth.token : undefined;
    try {
      if (!token) {
        throw new Error('missing token');
      }
      const payload = await this.jwt.verifyAsync<AccessTokenPayload>(token, {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        algorithms: ['HS256'],
      });
      await client.join(userRoom(payload.sub));
      client.data.userId = payload.sub;
    } catch {
      this.logger.debug(`Rejected unauthenticated socket ${client.id}`);
      client.emit('error', { message: 'Unauthorized' });
      client.disconnect(true);
    }
  }
}
