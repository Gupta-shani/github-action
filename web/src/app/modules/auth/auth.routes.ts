import type { Routes } from '@angular/router';

/** Signing in, changing and resetting a forgotten password: the pages a person sees without a session. */
export const AUTH_ROUTES: Routes = [
  { path: 'login', loadComponent: () => import('./login/login').then((m) => m.Login) },
  {
    path: 'change-password',
    loadComponent: () => import('./change-password/change-password').then((m) => m.ChangePassword),
  },
  {
    // The same page: the OTP sent to the registered mobile replaces the current password.
    path: 'forgot-password',
    loadComponent: () => import('./change-password/change-password').then((m) => m.ChangePassword),
    data: { forgot: true },
  },
];
