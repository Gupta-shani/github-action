import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  type ApplicationConfig,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import {
  PreloadAllModules,
  provideRouter,
  withPreloading,
  withViewTransitions,
} from '@angular/router';
import { routes } from './app.routes';
import { authInterceptor } from './core/auth.interceptor';
import { flipCards } from './core/card-flip';
import { revealAlerts } from './core/reveal-alerts';
import { searchableSelects } from './shared/searchable-select';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideAppInitializer(searchableSelects),
    provideAppInitializer(revealAlerts),
    provideHttpClient(withInterceptors([authInterceptor])),
    // Once the first page is up, the other pages (the map among them) are fetched in the background, so opening one
    // later does not wait for its code.
    provideRouter(
      routes,
      withPreloading(PreloadAllModules),
      // The first page of a load has nothing to turn from, and Chrome refuses a transition while the page is still loading
      // (Angular logs it as InvalidStateError), so the first navigation draws without one.
      withViewTransitions({ skipInitialTransition: true, onViewTransitionCreated: flipCards }),
    ),
  ],
};
