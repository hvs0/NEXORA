import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, Length, Matches } from 'class-validator';
import { CONNECTION_STATES, ConnectionState, DEVICE_CATEGORIES, DeviceCategory } from '@nexora/shared-types';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { DEVICE_CATALOG } from '../device-catalog';

const MODEL_KEYS = DEVICE_CATALOG.map((model) => model.key);

export class CreateDeviceDto {
  @IsIn(MODEL_KEYS)
  modelKey!: string;

  @IsString()
  @Matches(/^[A-Za-z0-9-]{6,64}$/, { message: 'serialNumber must be 6-64 letters, digits or hyphens' })
  serialNumber!: string;

  @IsOptional()
  @IsString()
  @Length(2, 80)
  displayName?: string;
}

export class UpdateDeviceDto {
  @IsOptional()
  @IsString()
  @Length(2, 80)
  displayName?: string;
}

export class ListDevicesQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(DEVICE_CATEGORIES)
  category?: DeviceCategory;

  @IsOptional()
  @IsIn(CONNECTION_STATES)
  connectionState?: ConnectionState;

  @IsOptional()
  @IsString()
  @Length(1, 80)
  q?: string;

  @IsOptional()
  @IsIn(['createdAt', 'displayName', 'lastSyncAt', 'batteryLevel'])
  sort: 'createdAt' | 'displayName' | 'lastSyncAt' | 'batteryLevel' = 'createdAt';

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.toLowerCase() : value))
  @IsIn(['asc', 'desc'])
  order: 'asc' | 'desc' = 'desc';
}

export class CompareQueryDto {
  /** Comma-separated device ids, 2 to 4 entries. */
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.split(',').map((id) => id.trim()) : value))
  ids!: string[];
}
