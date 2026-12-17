import { Module } from '@nestjs/common';
import { TransfersController } from './transfers.controller';
import { MeTransfersController } from './me-transfers.controller';
import { TransfersService } from './transfers.service';
import { TransferStorageService } from './transfer-storage.service';

@Module({
  controllers: [TransfersController, MeTransfersController],
  providers: [TransfersService, TransferStorageService],
  exports: [TransfersService, TransferStorageService],
})
export class TransfersModule {}
