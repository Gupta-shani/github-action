import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { GisModule } from '../gis/gis.module.js';
import { BrandingController } from './branding.controller.js';
import { BrandingService } from './branding.service.js';

@Module({
  imports: [AuthModule, GisModule],
  controllers: [BrandingController],
  providers: [BrandingService],
})
export class BrandingModule {}
