import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { HierarchyModule } from '../hierarchy/hierarchy.module.js';
import { DataAssignmentsController } from './controllers/data-assignments.controller.js';
import { DataAssignmentsService } from './services/data-assignments.service.js';

@Module({
  imports: [AuthModule, HierarchyModule],
  controllers: [DataAssignmentsController],
  providers: [DataAssignmentsService],
})
export class DataAssignmentsModule {}
