import type { Route } from '@angular/router';
import { routes } from './app.routes';
import { authGuard } from './core/auth.guard';
import { NAV, type NavItem, type NavLeaf } from './core/nav';
import { permissionGuard } from './core/permission.guard';

/** Pages every signed-in person may open, by design: the dashboard (limited to their places) and their own profile. */
const OPEN_TO_EVERYONE = ['', 'profile'];

const shell = routes.find((route) => route.path === '' && route.children)!;
const pages = shell.children!.filter((route): route is Route & { path: string } => !!route.loadComponent);

/** Every menu entry, groups opened, with the permission it is shown for. */
const menu = (items: (NavItem | NavLeaf)[]): { path: string; permission?: string }[] =>
  items.flatMap((item) => [
    ...('children' in item && item.children ? [] : [{ path: item.path, permission: item.permission }]),
    ...menu('children' in item ? (item.children ?? []) : []),
  ]);

describe('routes', () => {
  it('opens the portal pages only after sign-in', () => {
    expect(shell.canActivate).toContain(authGuard);
  });

  it.each(pages.filter((page) => !OPEN_TO_EVERYONE.includes(page.path)).map((page) => [page.path, page] as const))(
    '%s checks a permission before it opens',
    (_path, page) => {
      expect(page.canActivate).toContain(permissionGuard);
      // The guard lets a route without a permission through, so the permission itself must be there.
      expect(page.data?.['permission']).toMatch(/^[a-z_]+\.[A-Z]+$/);
    },
  );

  it('leaves only the dashboard and the profile open to every signed-in person', () => {
    const open = pages.filter((page) => !page.canActivate?.includes(permissionGuard)).map((page) => page.path);
    expect(open).toEqual(OPEN_TO_EVERYONE);
  });

  it('shows a menu entry for the same permission its page checks', () => {
    const byPath = new Map(pages.map((page) => [page.path, page.data?.['permission'] as string | undefined]));
    for (const entry of menu(NAV)) {
      expect(byPath.has(entry.path), entry.path).toBe(true);
      expect(entry.permission, entry.path).toBe(byPath.get(entry.path));
    }
  });
});
