import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './modules/auth/auth.module.js';
import { HealthController } from './common/controllers/health.controller.js';
import { validateEnv } from './config/env.js';
import { GisModule } from './modules/gis/gis.module.js';
import { DashboardModule } from './modules/dashboard/dashboard.module.js';
import { MobileAuthModule } from './modules/mobile-auth/mobile-auth.module.js';
import { MobileMapModule } from './modules/mobile-map/mobile-map.module.js';
import { SurveyModule } from './modules/survey/survey.module.js';
import { HierarchyModule } from './modules/hierarchy/hierarchy.module.js';
import { MasterDataModule } from './modules/master-data/master-data.module.js';
import { DbModule } from './db/db.module.js';
import { AccessModule } from './modules/access/access.module.js';
import { RolesModule } from './modules/roles/roles.module.js';
import { RedisModule } from './redis/redis.module.js';
import { SmsModule } from './sms/sms.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { ProfileModule } from './modules/profile/profile.module.js';
import { BrandingModule } from './modules/branding/branding.module.js';
import { DataAssignmentsModule } from './modules/data-assignments/data-assignments.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    DbModule,
    RedisModule,
    SmsModule,
    AuthModule,
    MobileAuthModule,
    UsersModule,
    ProfileModule,
    BrandingModule,
    HierarchyModule,
    MasterDataModule,
    RolesModule,
    DataAssignmentsModule,
    AccessModule,
    GisModule,
    MobileMapModule,
    DashboardModule,
    SurveyModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
