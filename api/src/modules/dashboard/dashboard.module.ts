import { Module } from '@nestjs/common';
import { GisModule } from '../gis/gis.module.js';
import { DashboardController } from './controllers/dashboard.controller.js';
import { DashboardService } from './services/dashboard.service.js';

/** The dashboard: zones, projects and GIS files of the signed-in person's own places and below. */
@Module({
  imports: [GisModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
