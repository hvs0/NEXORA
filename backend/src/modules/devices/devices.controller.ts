import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, AuthUser } from '../../common/decorators/auth.decorators';
import { DevicesService } from './devices.service';
import { CompareQueryDto, CreateDeviceDto, ListDevicesQueryDto, UpdateDeviceDto } from './dto/devices.dto';

@ApiTags('devices')
@ApiBearerAuth()
@Controller('devices')
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}

  @Get('discovery')
  discovery() {
    return this.devices.discovery();
  }

  @Get('compare')
  compare(@CurrentUser() user: AuthUser, @Query() query: CompareQueryDto) {
    if (!Array.isArray(query.ids) || query.ids.length < 2 || query.ids.length > 4) {
      throw new BadRequestException('Provide between 2 and 4 device ids');
    }
    const ids = query.ids.map((id) => {
      if (!/^[0-9a-f-]{36}$/i.test(id)) {
        throw new BadRequestException(`Invalid device id ${id}`);
      }
      return id;
    });
    return this.devices.compare(user.id, [...new Set(ids)]);
  }

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() query: ListDevicesQueryDto) {
    return this.devices.list(user.id, query);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateDeviceDto) {
    return this.devices.create(user.id, dto);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.devices.get(user.id, id);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateDeviceDto) {
    return this.devices.update(user.id, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.devices.remove(user.id, id);
  }

  @Get(':id/status')
  status(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.devices.status(user.id, id);
  }

  @Get(':id/capabilities')
  capabilities(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.devices.capabilities(user.id, id);
  }

  @Post(':id/connect')
  connect(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.devices.connect(user.id, id);
  }

  @Post(':id/disconnect')
  disconnect(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.devices.disconnect(user.id, id);
  }

  @Post(':id/sync')
  @HttpCode(HttpStatus.OK)
  sync(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.devices.sync(user.id, id);
  }
}
