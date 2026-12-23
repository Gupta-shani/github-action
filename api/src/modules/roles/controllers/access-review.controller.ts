import {
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Query,
  Req,
} from '@nestjs/common';
import { Client, type ClientInfo } from '../../auth/decorators/client-info.js';
import type { AuthenticatedRequest } from '../../auth/guards/session-auth.guard.js';
import { AccessReviewService } from '../services/access-review.service.js';
import { AccessReviewQuery } from '../dto/role-assignment.dto.js';

/** Access is decided per request by the database (see AdminTransaction), on top of the global login guard. */
@Controller('access-review')
export class AccessReviewController {
  constructor(private readonly review: AccessReviewService) {}

  @Get()
  list(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Query() query: AccessReviewQuery,
  ) {
    return this.review.list(user, client, query);
  }

  @Get(':userId/effective')
  effective(
    @Req() { user }: AuthenticatedRequest,
    @Client() client: ClientInfo,
    @Param('userId', ParseIntPipe) userId: number,
  ) {
    return this.review.effective(user, client, userId);
  }
}
