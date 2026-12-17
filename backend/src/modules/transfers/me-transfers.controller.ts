import { Controller, Get, Param, ParseUUIDPipe, Query, ValidationPipe } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/auth.decorators';
import { ListTransfersQueryDto } from './transfers.dto';
import { TransfersService } from './transfers.service';

/**
 * Signed-in user view of their own transfers (website dashboard).
 * Authenticated by the user's JWT: the global JwtAuthGuard validates it and sets `user`.
 * This controller is deliberately NOT @Public and does NOT use ClientAuthGuard.
 */
@ApiTags('transfers')
@ApiBearerAuth()
@Controller('me/transfers')
export class MeTransfersController {
  constructor(private readonly transfers: TransfersService) {}

  @Get()
  @ApiOperation({ summary: "List the signed-in user's transfers across all their devices (paginated)" })
  list(@CurrentUser() user: AuthUser, @Query(new ValidationPipe({ transform: true })) query: ListTransfersQueryDto) {
    return this.transfers.listForUser(user.id, query.page, query.limit);
  }

  @Get(':id')
  @ApiOperation({ summary: "Get one of the signed-in user's transfers (404 for anyone else's)" })
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.transfers.getForUser(user.id, id);
  }
}
