import { Injectable, NotFoundException } from '@nestjs/common';
import { Notification, NotificationType, Prisma } from '@prisma/client';
import type { NotificationDto, Paginated } from '@nexora/shared-types';
import { REALTIME_EVENTS } from '@nexora/shared-types';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { pageRange } from '../../common/dto/pagination.dto';
import { ListNotificationsQueryDto } from './dto/notifications.dto';

export function toNotificationDto(notification: Notification): NotificationDto {
  return {
    id: notification.id,
    type: notification.type,
    title: notification.title,
    message: notification.message,
    readAt: notification.readAt?.toISOString() ?? null,
    createdAt: notification.createdAt.toISOString(),
  };
}

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
  ) {}

  async create(userId: string, type: NotificationType, title: string, message: string): Promise<NotificationDto> {
    const notification = await this.prisma.notification.create({ data: { userId, type, title, message } });
    const dto = toNotificationDto(notification);
    this.realtime.emitToUser(userId, REALTIME_EVENTS.notificationCreated, dto);
    return dto;
  }

  async list(userId: string, query: ListNotificationsQueryDto): Promise<Paginated<NotificationDto>> {
    const where: Prisma.NotificationWhereInput = {
      userId,
      ...(query.unread === true ? { readAt: null } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, ...pageRange(query) }),
      this.prisma.notification.count({ where }),
    ]);
    return { items: items.map(toNotificationDto), total, page: query.page, limit: query.limit };
  }

  async markRead(userId: string, id: string): Promise<NotificationDto> {
    const owned = await this.prisma.notification.findFirst({ where: { id, userId } });
    if (!owned) {
      throw new NotFoundException('Notification not found');
    }
    const updated = owned.readAt
      ? owned
      : await this.prisma.notification.update({ where: { id }, data: { readAt: new Date() } });
    return toNotificationDto(updated);
  }

  async markAllRead(userId: string): Promise<{ updated: number }> {
    const result = await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: result.count };
  }
}
