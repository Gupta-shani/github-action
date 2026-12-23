import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { returnPath } from './return-path';
import { AuthService } from './services/auth.service';

/**
 * After a page reload the page knows nobody, so one question to the server (the cookie) restores the session before
 * redirecting. A survey photo or plot page asked for without a session is remembered, to open after sign-in.
 */
export const authGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (auth.session() !== null || (await auth.refresh())) return true;
  const next = returnPath(state?.url);
  return router.createUrlTree(['/login'], next ? { queryParams: { next } } : {});
};
