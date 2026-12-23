import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { MasterDataController } from './controllers/master-data.controller.js';
import { MasterDataService } from './services/master-data.service.js';

@Module({
  imports: [AuthModule],
  controllers: [MasterDataController],
  providers: [MasterDataService],
})
export class MasterDataModule {}
