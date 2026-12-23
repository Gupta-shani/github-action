import type { Routes } from '@angular/router';
import { permissionGuard } from '../../core/permission.guard';

/** Surveys: the list and review, reports, the log, reviewer mode and the form. */
export const SURVEY_ROUTES: Routes = [
  {
    path: 'survey/submissions',
    canActivate: [permissionGuard],
    data: { permission: 'survey.VIEW' },
    loadComponent: () => import('./submissions/submissions').then((m) => m.Submissions),
  },
  {
    path: 'survey/submissions/:id',
    canActivate: [permissionGuard],
    data: { permission: 'survey.VIEW' },
    loadComponent: () => import('./submission/submission').then((m) => m.Submission),
  },
  {
    path: 'survey/plots',
    canActivate: [permissionGuard],
    data: { permission: 'survey.VIEW' },
    loadComponent: () => import('./plots/plots').then((m) => m.SurveyedPlots),
  },
  {
    path: 'survey/plots/:layerId/:featureId',
    canActivate: [permissionGuard],
    data: { permission: 'survey.VIEW' },
    loadComponent: () => import('./plot/plot').then((m) => m.SurveyPlot),
  },
  {
    path: 'survey/photos/:id',
    canActivate: [permissionGuard],
    data: { permission: 'survey.VIEW' },
    loadComponent: () => import('./photo/photo').then((m) => m.SurveyPhoto),
  },
  {
    path: 'survey/changes',
    canActivate: [permissionGuard],
    data: { permission: 'survey.VIEW' },
    loadComponent: () => import('./changes/changes').then((m) => m.Changes),
  },
  {
    path: 'survey/plot-changes',
    canActivate: [permissionGuard],
    data: { permission: 'survey.VIEW' },
    loadComponent: () => import('./plot-changes/plot-changes').then((m) => m.PlotChanges),
  },
  {
    path: 'survey/activity',
    canActivate: [permissionGuard],
    data: { permission: 'survey.VIEW' },
    loadComponent: () => import('./activity/activity').then((m) => m.Activity),
  },
  {
    path: 'survey/log',
    canActivate: [permissionGuard],
    data: { permission: 'survey_log.VIEW' },
    loadComponent: () => import('./survey-log/survey-log').then((m) => m.SurveyLog),
  },
  { path: 'survey/review-mode', redirectTo: 'survey/settings' },
  {
    path: 'survey/settings',
    canActivate: [permissionGuard],
    data: { permission: 'survey_review_mode.VIEW' },
    loadComponent: () => import('./admin-settings/admin-settings').then((m) => m.AdminSettingsPage),
  },
  {
    path: 'survey/form',
    canActivate: [permissionGuard],
    data: { permission: 'survey_form.VIEW' },
    loadComponent: () => import('./survey-form/survey-form').then((m) => m.SurveyFormPage),
  },
];
