import type { Routes } from '@angular/router';
import { authGuard } from './core/auth.guard';
import { AUTH_ROUTES } from './modules/auth/auth.routes';
import { DASHBOARD_ROUTES } from './modules/dashboard/dashboard.routes';
import { MAP_ROUTES } from './modules/map/map.routes';
import { MASTER_DATA_ROUTES } from './modules/master-data/master-data.routes';
import { PROFILE_ROUTES } from './modules/profile/profile.routes';
import { SURVEY_ROUTES } from './modules/survey/survey.routes';

/** Each module lists its own pages; a page's code is fetched when it is first opened. */
export const routes: Routes = [
  ...AUTH_ROUTES,
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () => import('./layout/shell').then((m) => m.Shell),
    children: [...DASHBOARD_ROUTES, ...MASTER_DATA_ROUTES, ...MAP_ROUTES, ...SURVEY_ROUTES, ...PROFILE_ROUTES],
  },
  { path: '**', redirectTo: '' },
];
