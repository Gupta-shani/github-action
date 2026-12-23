import { TestBed } from '@angular/core/testing';
import {
  type ActivatedRouteSnapshot,
  type RouterStateSnapshot,
  UrlTree,
  provideRouter,
} from '@angular/router';
import { permissionGuard } from './permission.guard';
import { AuthService } from './services/auth.service';

describe('permissionGuard', () => {
  function run(data: Record<string, unknown>, granted: string[]) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: { can: (permission: string) => granted.includes(permission) },
        },
      ],
    });
    return TestBed.runInInjectionContext(() =>
      permissionGuard({ data } as unknown as ActivatedRouteSnapshot, {} as RouterStateSnapshot),
    );
  }

  it('opens a page that asks for no permission', () => {
    expect(run({}, [])).toBe(true);
  });

  it('opens a page whose permission the role carries', () => {
    expect(run({ permission: 'field_admin.VIEW' }, ['field_admin.VIEW'])).toBe(true);
  });

  it('sends a person without the permission to the dashboard instead', () => {
    const result = run({ permission: 'field_admin.VIEW' }, ['gis_file.VIEW']);
    expect(result).toBeInstanceOf(UrlTree);
    expect(String(result)).toBe('/');
  });
});
