import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { TelemetryIngestResult } from '@nexora/shared-types';
import { CurrentUser, AuthUser } from '../../common/decorators/auth.decorators';
import { TelemetryService } from './telemetry.service';
import { HistoryQueryDto, IngestTelemetryDto, TelemetryQueryDto } from './dto/telemetry.dto';

@ApiTags('telemetry')
@ApiBearerAuth()
@Controller('devices/:id/telemetry')
export class TelemetryController {
  constructor(private readonly telemetry: TelemetryService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  ingest(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: IngestTelemetryDto,
  ): Promise<TelemetryIngestResult> {
    return this.telemetry.ingestForOwner(user.id, id, body.readings);
  }

  @Get()
  list(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() query: TelemetryQueryDto) {
    return this.telemetry.listRaw(user.id, id, query);
  }

  @Get('latest')
  latest(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.telemetry.latest(user.id, id);
  }

  @Get('history')
  history(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() query: HistoryQueryDto) {
    return this.telemetry.history(user.id, id, query.metric, query.bucket, query.from, query.to);
  }
}
