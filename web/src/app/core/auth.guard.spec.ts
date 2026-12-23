import { TestBed } from '@angular/core/testing';
import {
  type ActivatedRouteSnapshot,
  type RouterStateSnapshot,
  UrlTree,
  provideRouter,
} from '@angular/router';
import { authGuard } from './auth.guard';
import { AuthService } from './services/auth.service';

describe('authGuard', () => {
  function run(auth: { session: () => unknown; refresh: () => Promise<boolean> }, url = '/') {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: AuthService, useValue: auth }],
    });
    return TestBed.runInInjectionContext(() =>
      authGuard({} as ActivatedRouteSnapshot, { url } as RouterStateSnapshot),
    ) as Promise<boolean | UrlTree>;
  }

  it('lets a signed-in person through without asking the API', async () => {
    let asked = false;
    const result = await run({
      session: () => ({ csrfToken: 'csrf' }),
      refresh: () => ((asked = true), Promise.resolve(true)),
    });
    expect(result).toBe(true);
    expect(asked).toBe(false);
  });

  it('restores the session after a page reload', async () => {
    expect(await run({ session: () => null, refresh: () => Promise.resolve(true) })).toBe(true);
  });

  it('sends a person without a session to the login page', async () => {
    const result = await run({ session: () => null, refresh: () => Promise.resolve(false) });
    expect(result).toBeInstanceOf(UrlTree);
    expect(String(result)).toBe('/login');
  });

  it('remembers a survey photo or plot page to open after sign-in, and nothing else', async () => {
    const out = { session: () => null, refresh: () => Promise.resolve(false) };
    expect(String(await run(out, '/survey/photos/7'))).toBe('/login?next=%2Fsurvey%2Fphotos%2F7');
    TestBed.resetTestingModule();
    expect(String(await run(out, '/admin/users'))).toBe('/login');
  });
});
