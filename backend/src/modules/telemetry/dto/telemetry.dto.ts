import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsIn, IsISO8601, IsNumber, IsOptional, IsString, ValidateNested } from 'class-validator';
import { METRICS, MetricType } from '@nexora/shared-types';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export class ReadingDto {
  @IsIn(METRICS)
  metric!: MetricType;

  @IsNumber({ allowNaN: false, allowInfinity: false })
  value!: number;

  @IsISO8601()
  recordedAt!: string;
}

export class IngestTelemetryDto {
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ReadingDto)
  readings!: ReadingDto[];
}

export class TelemetryQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(METRICS)
  metric?: MetricType;

  @IsOptional()
  @IsISO8601()
  from?: string;

  @IsOptional()
  @IsISO8601()
  to?: string;
}

export class HistoryQueryDto {
  @IsIn(METRICS)
  metric!: MetricType;

  @IsOptional()
  @IsIn(['hour', 'day'])
  bucket: 'hour' | 'day' = 'hour';

  @IsOptional()
  @IsISO8601()
  from?: string;

  @IsOptional()
  @IsISO8601()
  to?: string;
}

export class DeviceIdParamDto {
  @IsString()
  id!: string;
}
