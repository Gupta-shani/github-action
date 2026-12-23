import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { GisModule } from '../gis/gis.module.js';
import { ProfileController } from './profile.controller.js';
import { ProfileService } from './profile.service.js';

@Module({
  imports: [AuthModule, GisModule],
  controllers: [ProfileController],
  providers: [ProfileService],
})
export class ProfileModule {}
