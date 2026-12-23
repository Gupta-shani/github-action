import { inject } from '@angular/core';
import { type CanActivateFn, Router } from '@angular/router';
import { AuthService } from './services/auth.service';

/** Sends a user without the route's `permission` (set in the route data) to the dashboard instead of a page that would only answer 403. */
export const permissionGuard: CanActivateFn = (route) => {
  const permission = route.data['permission'] as string | undefined;
  return !permission || inject(AuthService).can(permission) || inject(Router).createUrlTree(['/']);
};
