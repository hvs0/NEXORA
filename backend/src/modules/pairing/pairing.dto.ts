import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsString, Length, Matches, MaxLength, MinLength } from 'class-validator';

export enum ClientPlatformDto {
  ANDROID = 'ANDROID',
  WINDOWS = 'WINDOWS',
}

export class CompletePairingDto {
  @ApiProperty({ description: 'One-time token from the QR code shown by the signed-in device' })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{32,128}$/)
  token!: string;

  @ApiProperty({ example: 'Raunak Pixel 8' })
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  @Matches(/^[^\u0000-\u001f\u007f]+$/, { message: 'name must not contain control characters' })
  name!: string;

  @ApiProperty({ enum: ClientPlatformDto })
  @IsEnum(ClientPlatformDto)
  platform!: ClientPlatformDto;
}

export class ClientIdParamDto {
  @IsString()
  @Length(36, 36)
  id!: string;
}
