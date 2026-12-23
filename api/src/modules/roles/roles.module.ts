import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { AccessReviewController } from './controllers/access-review.controller.js';
import { RoleAssignmentsController } from './controllers/role-assignments.controller.js';
import { RolesController } from './controllers/roles.controller.js';
import { AccessReviewService } from './services/access-review.service.js';
import { RoleAssignmentsService } from './services/role-assignments.service.js';
import { RolesService } from './services/roles.service.js';

@Module({
  imports: [AuthModule],
  controllers: [
    RolesController,
    RoleAssignmentsController,
    AccessReviewController,
  ],
  providers: [RolesService, RoleAssignmentsService, AccessReviewService],
})
export class RolesModule {}
