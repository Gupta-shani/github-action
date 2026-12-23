import { Controller, Get, Req } from '@nestjs/common';
import { Client, type ClientInfo } from '../../auth/decorators/client-info.js';
import type { AuthenticatedRequest } from '../../auth/guards/session-auth.guard.js';
import { DashboardService } from '../services/dashboard.service.js';

@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  /** The dashboard of the signed-in person: their own places and everything below them. */
  @Get()
  get(@Req() { user }: AuthenticatedRequest, @Client() client: ClientInfo) {
    return this.dashboard.get(user, client);
  }
}
