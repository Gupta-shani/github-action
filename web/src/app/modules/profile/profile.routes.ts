import type { Routes } from '@angular/router';

/** My profile: every signed-in user, no permission needed. */
export const PROFILE_ROUTES: Routes = [
  { path: 'profile', loadComponent: () => import('./profile').then((m) => m.ProfilePage) },
];
