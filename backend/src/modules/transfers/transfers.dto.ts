import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class TransferFileInputDto {
  @ApiProperty({ example: 'IMG_2041.jpg' })
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name!: string;

  @ApiProperty({ example: 'image/jpeg' })
  @IsString()
  @MaxLength(127)
  @Matches(/^[a-zA-Z0-9.+-]+\/[a-zA-Z0-9.+*-]+$/, { message: 'mimeType must look like type/subtype' })
  mimeType!: string;

  @ApiProperty({ description: 'Size in bytes; must be at least 1' })
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  sizeBytes!: number;

  @ApiProperty({ description: 'Lowercase hex SHA-256 of the whole file' })
  @Matches(/^[a-fA-F0-9]{64}$/, { message: 'sha256 must be 64 hex characters' })
  sha256!: string;
}

export class CreateTransferDto {
  @ApiProperty({ description: 'Paired receiver client id (same user)' })
  @IsUUID()
  receiverClientId!: string;

  @ApiProperty({ type: [TransferFileInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => TransferFileInputDto)
  files!: TransferFileInputDto[];
}

export class ListTransfersQueryDto {
  @IsInt()
  @Min(1)
  @Type(() => Number)
  page: number = 1;

  @IsInt()
  @Min(1)
  @Max(100)
  @Type(() => Number)
  limit: number = 20;
}
