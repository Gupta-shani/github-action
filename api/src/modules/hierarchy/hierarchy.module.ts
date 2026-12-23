import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { HierarchyController } from './controllers/hierarchy.controller.js';
import { HierarchyService } from './services/hierarchy.service.js';

@Module({
  imports: [AuthModule],
  controllers: [HierarchyController],
  providers: [HierarchyService],
  exports: [HierarchyService],
})
export class HierarchyModule {}
