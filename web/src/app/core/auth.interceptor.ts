import type { HttpErrorResponse, HttpInterceptorFn, HttpRequest } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, from, switchMap, throwError } from 'rxjs';
import { screenName } from './nav';
import { AuthService, SESSION_API } from './services/auth.service';
import { tab, TAB_HEADER } from './tab-session';

const READ_ONLY = new Set(['GET', 'HEAD', 'OPTIONS']);
export const SCREEN_HEADER = 'X-Screen';

/**
 * Every API request says which tab sent it, so the API reads that tab's session cookie (each tab signs in on its own), and
 * from which screen, for the audit trail.
 * Adds the CSRF token to every request that changes something (the session cookie travels by itself). On a 401 it asks the
 * server about the session once and retries; if that fails, the shell tells the user the session ended.
 */
export const authInterceptor: HttpInterceptorFn = (original, next) => {
  const router = inject(Router);
  const req = original.url.startsWith('/api/')
    ? original.clone({
        setHeaders: { [TAB_HEADER]: tab.id(), [SCREEN_HEADER]: screenName(router.url) },
      })
    : original;
  if (req.url.includes('/auth/')) {
    return next(req);
  }
  const auth = inject(AuthService);
  const send = (request: HttpRequest<unknown>) => {
    const csrf = auth.csrfToken();
    return next(
      csrf && !READ_ONLY.has(request.method)
        ? request.clone({ setHeaders: { 'X-CSRF-Token': csrf } })
        : request,
    );
  };

  return send(req).pipe(
    catchError((error: HttpErrorResponse) => {
      // A 401 from the session check is its answer: refreshing on it would wait for itself forever.
      if (error.status !== 401 || req.url === SESSION_API) {
        return throwError(() => error);
      }
      return from(auth.refresh()).pipe(
        switchMap((refreshed) => {
          // A session that ended is announced by the shell (SessionEnded), which then opens the login page.
          return refreshed ? send(req) : throwError(() => error);
        }),
      );
    }),
  );
};
