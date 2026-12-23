import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { HierarchyModule } from '../hierarchy/hierarchy.module.js';
import { CatalogController } from './controllers/catalog.controller.js';
import { PoliciesController } from './controllers/policies.controller.js';
import { CatalogService } from './services/catalog.service.js';
import { PoliciesService } from './services/policies.service.js';

@Module({
  imports: [AuthModule, HierarchyModule],
  controllers: [CatalogController, PoliciesController],
  providers: [CatalogService, PoliciesService],
})
export class AccessModule {}
