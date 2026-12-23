import { Module } from '@nestjs/common';
import { GisModule } from '../gis/gis.module.js';
import { MobileMapController } from './controllers/mobile-map.controller.js';
import { MobileMapService } from './services/mobile-map.service.js';

/** The map screen of the mobile app: zone and scheme choices, and the scheme's GIS files. */
@Module({
  imports: [GisModule],
  controllers: [MobileMapController],
  providers: [MobileMapService],
})
export class MobileMapModule {}
