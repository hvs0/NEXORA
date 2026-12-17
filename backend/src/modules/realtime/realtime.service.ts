import { Injectable } from '@nestjs/common';
import type { Server } from 'socket.io';

export function userRoom(userId: string): string {
  return `user:${userId}`;
}

/**
 * Publishes events to the authenticated owner's room only. Clients join their own room
 * during the handshake, so a user never receives another user's device updates.
 */
@Injectable()
export class RealtimeService {
  private server?: Server;

  attach(server: Server): void {
    this.server = server;
  }

  emitToUser(userId: string, event: string, payload: unknown): void {
    this.server?.to(userRoom(userId)).emit(event, payload);
  }
}
