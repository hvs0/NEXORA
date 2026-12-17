import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, AuthUser, Public } from '../../common/decorators/auth.decorators';
import { PairingService } from './pairing.service';
import { ClientIdParamDto, CompletePairingDto } from './pairing.dto';

@ApiTags('pairing')
@Controller()
export class PairingController {
  constructor(private readonly pairing: PairingService) {}

  @ApiBearerAuth()
  @Post('pairing/tokens')
  @ApiOperation({ summary: 'Create a one-time pairing token for a QR code (signed-in user)' })
  createToken(@CurrentUser() user: AuthUser) {
    return this.pairing.createPairingToken(user.id);
  }

  /** Called by the phone or desktop being paired. It has no user JWT, only the one-time token. */
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('pairing/complete')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Redeem a pairing token and receive a client credential (shown once)' })
  complete(@Body() dto: CompletePairingDto) {
    return this.pairing.completePairing({
      token: dto.token,
      name: dto.name,
      platform: dto.platform,
    });
  }

  @ApiBearerAuth()
  @Get('clients')
  @ApiOperation({ summary: 'List paired clients for the signed-in user' })
  list(@CurrentUser() user: AuthUser) {
    return this.pairing.listClients(user.id);
  }

  @ApiBearerAuth()
  @Delete('clients/:id')
  @ApiOperation({ summary: 'Revoke a paired client and cancel its active transfers' })
  revoke(@CurrentUser() user: AuthUser, @Param() params: ClientIdParamDto) {
    return this.pairing.revokeClient(user.id, params.id);
  }
}
