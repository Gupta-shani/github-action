import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { GisModule } from '../gis/gis.module.js';
import { MapChangesController } from './controllers/map-changes.controller.js';
import { PhotosController } from './controllers/photos.controller.js';
import { ReviewModesController } from './controllers/review-modes.controller.js';
import { ReviewersController } from './controllers/reviewers.controller.js';
import { SubmissionsController } from './controllers/submissions.controller.js';
import { SurveyFormController } from './controllers/survey-form.controller.js';
import { SurveyReportsController } from './controllers/survey-reports.controller.js';
import { MapChangesService } from './services/map-changes.service.js';
import { PhotoSweeper } from './services/photo-sweeper.js';
import { PhotosService } from './services/photos.service.js';
import { ReviewModeService } from './services/review-mode.service.js';
import { ReviewersService } from './services/reviewers.service.js';
import { SubmissionsService } from './services/submissions.service.js';
import { SurveyFormService } from './services/survey-form.service.js';
import { SurveyReportsService } from './services/survey-reports.service.js';
import { SurveyedPlotsService } from './services/surveyed-plots.service.js';

/** Surveys: the one form, submissions with old/new values and shape, photos, review per scheme, reports, and survey.log. */
@Module({
  imports: [AuthModule, GisModule],
  controllers: [
    MapChangesController,
    SurveyFormController,
    SubmissionsController,
    PhotosController,
    ReviewModesController,
    ReviewersController,
    SurveyReportsController,
  ],
  providers: [
    MapChangesService,
    PhotoSweeper,
    SurveyFormService,
    SubmissionsService,
    PhotosService,
    ReviewModeService,
    ReviewersService,
    SurveyReportsService,
    SurveyedPlotsService,
  ],
})
export class SurveyModule {}
