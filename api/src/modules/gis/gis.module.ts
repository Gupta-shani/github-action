import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { BasemapsController } from './controllers/basemaps.controller.js';
import { BasemapsService } from './services/basemaps.service.js';
import { DatasetsController } from './controllers/datasets.controller.js';
import { DownloadsController } from './controllers/downloads.controller.js';
import { DatasetsService } from './services/datasets.service.js';
import { ExportService } from './services/export.service.js';
import { GdalService } from './services/gdal.service.js';
import { GisAccess } from './services/gis-access.service.js';
import { ImportService } from './services/import.service.js';
import { LayersController } from './controllers/layers.controller.js';
import { LayersService } from './services/layers.service.js';
import { StorageService } from './services/storage.service.js';
import { VillagesController } from './controllers/villages.controller.js';
import { VillagesService } from './services/villages.service.js';

/** GIS files and the map: upload and background import, layers and styles, vector tiles, attribute table, export, basemaps, villages. */
@Module({
  imports: [AuthModule],
  controllers: [
    DatasetsController,
    LayersController,
    BasemapsController,
    DownloadsController,
    VillagesController,
  ],
  providers: [
    GisAccess,
    DatasetsService,
    LayersService,
    ExportService,
    ImportService,
    GdalService,
    StorageService,
    BasemapsService,
    VillagesService,
  ],
  exports: [GisAccess, LayersService, StorageService],
})
export class GisModule {}
