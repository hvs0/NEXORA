import { NotFoundException } from '@nestjs/common';
import { Device } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * Loads a device only when it belongs to the caller. Foreign and missing ids both return 404,
 * so the API never reveals whether another user's device exists (no IDOR enumeration).
 */
export async function requireOwnedDevice(prisma: PrismaService, userId: string, deviceId: string): Promise<Device> {
  const device = await prisma.device.findFirst({ where: { id: deviceId, userId } });
  if (!device) {
    throw new NotFoundException('Device not found');
  }
  return device;
}
