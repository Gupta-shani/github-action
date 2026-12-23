import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../../core/services/auth.service';
import type { Permission, Role } from '../services/roles.service';
import { Roles } from './roles';

const API = '/api/v1/roles';
const role = (values: Partial<Role>): Role => ({
  id: 1,
  code: 'SURVEYOR',
  name: 'Surveyor',
  description: null,
  system: false,
  active: true,
  permissions: ['gis_file.VIEW'],
  users: 0,
  used: false,
  ...values,
});
const ROLES = [
  role({ id: 1, code: 'SECURITY_ADMIN', name: 'Security administrator', system: true, used: true }),
  role({ id: 2 }),
  role({ id: 3, code: 'VIEWER', name: 'Viewer', users: 4, used: true }),
  role({ id: 4, code: 'EMPTY', name: 'Empty', permissions: [] }),
];
const permission = (resource: string, action: string): Permission => ({
  code: `${resource}.${action}`,
  resource,
  resourceName: resource === 'gis_style' ? 'Layer styles' : 'GIS files',
  action,
  actionName: action,
});
const PERMISSIONS = [
  permission('gis_file', 'VIEW'),
  permission('gis_file', 'EXPORT'),
  permission('gis_style', 'UPDATE'),
];
const ALL = ['role_admin.VIEW', 'role_admin.CREATE', 'role_admin.UPDATE', 'role_admin.DELETE'];

describe('Roles page', () => {
  async function setup(permissions = ALL) {
    HTMLDialogElement.prototype.showModal ??= function () {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close ??= function () {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { can: (p: string) => permissions.includes(p) } },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(Roles);
    fixture.detectChanges();
    http
      .expectOne((r) => r.method === 'GET' && r.url === API)
      .flush({ rows: ROLES, total: ROLES.length });
    http.expectOne(`${API}/permissions`).flush(PERMISSIONS);
    // The list waits for two answers; a turn of the event loop lets both arrive before the page is checked.
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve));
      await fixture.whenStable();
      fixture.detectChanges();
    };
    await settle();
    const el = fixture.nativeElement as HTMLElement;
    const press = (text: string, scope = '') =>
      [...el.querySelectorAll<HTMLButtonElement>(`${scope} button`)]
        .find((button) => button.textContent?.trim() === text)!
        .click();
    const type = (id: string, value: string) => {
      const input = el.querySelector<HTMLInputElement>(`#${id}`)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    const tick = (code: string) => {
      el.querySelector<HTMLInputElement>(`[id="perm-${code}"]`)!.click();
      fixture.detectChanges();
    };
    const label = (text: string) =>
      el.querySelector<HTMLButtonElement>(`button[aria-label="${text}"]`);
    return { http, fixture, el, press, type, tick, label, settle };
  }

  it('lists the roles with how many mapped resources and users each has', async () => {
    const { el } = await setup();
    const cells = [...el.querySelectorAll('tbody tr:nth-child(3) td')].map((cell) =>
      cell.textContent?.trim(),
    );
    expect(cells.slice(0, 7)).toEqual(['3', 'VIEWER', 'Viewer', '-', '1', '4', 'Active']);
  });

  it('searches the list on the server once typing pauses', async () => {
    const { http, el, type, settle } = await setup();
    type('role-search', 'view');
    await new Promise((resolve) => setTimeout(resolve, 300));
    const page = http.expectOne((r) => r.url === API);
    expect([page.request.params.get('q'), page.request.params.get('limit')]).toEqual([
      'view',
      '25',
    ]);
    page.flush({ rows: ROLES.filter((role) => role.code === 'VIEWER'), total: 1 });
    await settle();
    expect(el.querySelectorAll('tbody tr').length).toBe(1);
    expect(el.querySelector('tbody')!.textContent).toContain('VIEWER');
  });

  it('offers delete only for a role that is not a system role and was never used', async () => {
    const { label } = await setup();
    expect(label('Delete SECURITY_ADMIN')).toBeNull();
    expect(label('Delete VIEWER')).toBeNull();
    expect(label('Delete SURVEYOR')).not.toBeNull();
  });

  it('shows a system role for reading only', async () => {
    const { el, fixture, label } = await setup();
    label('View SECURITY_ADMIN')!.click();
    fixture.detectChanges();
    const dialog = el.querySelector('dialog')!;
    expect(dialog.querySelector<HTMLInputElement>('#role-name')!.disabled).toBe(true);
    expect(dialog.querySelector('fieldset')!.disabled).toBe(true);
    expect(dialog.querySelector('button[type="submit"]')).toBeNull();
  });

  it('offers nothing but viewing to a role that may only view', async () => {
    const { el, label } = await setup(['role_admin.VIEW']);
    expect(el.textContent).not.toContain('Add role');
    expect(label('Edit SURVEYOR')).toBeNull();
    expect(label('View SURVEYOR')).not.toBeNull();
    expect(label('Delete SURVEYOR')).toBeNull();
  });

  it('does not send a role without a valid code and name', async () => {
    const { http, fixture, el, press, type } = await setup();
    press('Add role');
    fixture.detectChanges();
    type('role-code', '9x');
    press('Create', 'dialog');
    fixture.detectChanges();
    http.expectNone({ method: 'POST', url: API });
    expect(el.querySelector('dialog')!.textContent).toContain('Enter the name.');
    expect(el.querySelector('dialog')!.textContent).toContain('Enter a code');
  });

  it('creates a role with the ticked permissions, then reloads the list', async () => {
    const { http, fixture, el, press, type, tick, settle } = await setup();
    press('Add role');
    fixture.detectChanges();
    type('role-code', 'exporter');
    type('role-name', 'Exporter');
    tick('gis_file.EXPORT');
    el.querySelector<HTMLInputElement>('input[aria-label="All actions of Layer styles"]')!.click();
    fixture.detectChanges();
    expect(el.querySelector('dialog')!.textContent).toContain('2 resources access selected');
    press('Create', 'dialog');
    const request = http.expectOne({ method: 'POST', url: API });
    expect(request.request.body).toEqual({
      code: 'EXPORTER',
      name: 'Exporter',
      description: '',
      active: true,
      permissions: ['gis_file.EXPORT', 'gis_style.UPDATE'],
    });
    request.flush({ id: 9 });
    await settle();
    // The list is read again; what a role can be allowed is not.
    http
      .expectOne((r) => r.method === 'GET' && r.url === API)
      .flush({ rows: ROLES, total: ROLES.length });
    http.expectNone(`${API}/permissions`);
  });

  it('changes a role without letting its code be changed', async () => {
    const { http, fixture, el, press, tick, label } = await setup();
    label('Edit SURVEYOR')!.click();
    fixture.detectChanges();
    expect(el.querySelector<HTMLInputElement>('#role-code')!.disabled).toBe(true);
    expect(el.querySelector<HTMLInputElement>('[id="perm-gis_file.VIEW"]')!.checked).toBe(true);
    tick('gis_file.VIEW');
    tick('gis_style.UPDATE');
    press('Update', 'dialog');
    const request = http.expectOne({ method: 'PATCH', url: `${API}/2` });
    expect(request.request.body).toEqual({
      name: 'Surveyor',
      description: '',
      active: true,
      permissions: ['gis_style.UPDATE'],
    });
    request.flush(null);
  });

  it('asks before deleting, and shows the reason when the API refuses', async () => {
    const { http, fixture, el, press, label, settle } = await setup();
    label('Delete SURVEYOR')!.click();
    fixture.detectChanges();
    http.expectNone({ method: 'DELETE', url: `${API}/2` });
    press('Delete', 'dialog');
    http
      .expectOne({ method: 'DELETE', url: `${API}/2` })
      .flush(
        { message: 'A system role cannot be changed' },
        { status: 409, statusText: 'Conflict' },
      );
    await settle();
    expect(el.textContent).toContain('A system role cannot be changed');
  });

  it('shows every resource a role is mapped to, with its actions, when the count is clicked', async () => {
    const { el, fixture, label } = await setup();
    label('Show mapped resources of VIEWER')!.click();
    fixture.detectChanges();
    const dialog = el.querySelectorAll('dialog')[2]!;
    expect(dialog.hasAttribute('open')).toBe(true);
    const text = dialog.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('Mapped resources');
    expect(text).toContain('Viewer · VIEWER');
    expect(text).toMatch(/GIS files\s*gis_file\s*VIEW/);
    expect(text).not.toContain('EXPORT');
    expect(text).not.toContain('gis_style');
  });

  it('says so when a role is mapped to no resource', async () => {
    const { el, fixture, label } = await setup();
    label('Show mapped resources of EMPTY')!.click();
    fixture.detectChanges();
    expect(el.querySelectorAll('dialog')[2]!.textContent).toContain(
      'This role has no mapped resources yet.',
    );
  });

  it('shows who holds a role, with where each works, when the user count is clicked', async () => {
    const { http, el, fixture, label, settle } = await setup();
    label('Show users of VIEWER')!.click();
    fixture.detectChanges();
    const users = http.expectOne((r) => r.method === 'GET' && r.url === `${API}/3/users`);
    expect([users.request.params.get('q'), users.request.params.get('offset')]).toEqual(['', '0']);
    users.flush({
      rows: [
        {
          assignmentId: 9,
          userName: 'Meena Devi',
          username: 'meena.devi',
          places: 'Pda Zone 1',
          from: '2026-04-01T00:00:00Z',
          until: null,
        },
      ],
      total: 1,
    });
    await settle();
    const dialog = el.querySelectorAll('dialog')[3]!;
    expect(dialog.hasAttribute('open')).toBe(true);
    const text = dialog.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('Users of the role');
    expect(text).toContain('Viewer · VIEWER');
    expect(text).toContain('Meena Devi');
    expect(text).not.toContain('Default');
    expect(text).toContain('Pda Zone 1');
    // The search goes to the server once typing pauses.
    const search = dialog.querySelector<HTMLInputElement>('#role-users-search')!;
    search.value = 'meena';
    search.dispatchEvent(new Event('input'));
    await new Promise((resolve) => setTimeout(resolve, 300));
    const searched = http.expectOne((r) => r.url === `${API}/3/users`);
    expect(searched.request.params.get('q')).toBe('meena');
    searched.flush({ rows: [], total: 0 });
    await settle();
    expect(dialog.textContent).toContain('No user holds this role now.');
  });

  it('pages the users of a role on the server', async () => {
    const { http, el, fixture, label, settle } = await setup();
    label('Show users of VIEWER')!.click();
    fixture.detectChanges();
    const row = (i: number) => ({
      assignmentId: i,
      userName: `User ${i}`,
      username: `u${i}`,
      places: null,
      from: '2026-04-01T00:00:00Z',
      until: null,
    });
    http.expectOne((r) => r.url === `${API}/3/users`).flush({ rows: [row(1)], total: 30 });
    await settle();
    const dialog = el.querySelectorAll('dialog')[3]!;
    expect(dialog.textContent).toContain('1–25 of 30');
    [...dialog.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Next')!.click();
    const next = http.expectOne((r) => r.url === `${API}/3/users`);
    expect(next.request.params.get('offset')).toBe('25');
    next.flush({ rows: [row(11)], total: 30 });
    await settle();
    expect(dialog.textContent).toContain('User 11');
  });

  it('says so when nobody holds the role, and shows a refusal', async () => {
    const { http, el, fixture, label, settle } = await setup();
    label('Show users of EMPTY')!.click();
    fixture.detectChanges();
    http.expectOne((r) => r.url === `${API}/4/users`).flush({ rows: [], total: 0 });
    await settle();
    expect(el.querySelectorAll('dialog')[3]!.textContent).toContain('No user holds this role now.');
    el.querySelectorAll('dialog')[3]!.dispatchEvent(new Event('close'));
    label('Show users of VIEWER')!.click();
    fixture.detectChanges();
    http
      .expectOne((r) => r.url === `${API}/3/users`)
      .flush({ message: 'Role not found' }, { status: 404, statusText: 'Not Found' });
    await settle();
    expect(el.querySelectorAll('dialog')[3]!.textContent).toContain('Role not found');
  });

  it('always offers View, and opens a role that may be changed for reading only', async () => {
    const { el, fixture, label } = await setup();
    expect(label('View SURVEYOR')).not.toBeNull();
    expect(label('Edit SURVEYOR')).not.toBeNull();
    label('View SURVEYOR')!.click();
    fixture.detectChanges();
    const dialog = el.querySelector('dialog')!;
    expect(dialog.querySelector<HTMLInputElement>('#role-name')!.disabled).toBe(true);
    expect(dialog.querySelector('fieldset')!.disabled).toBe(true);
    expect(dialog.querySelector('button[type="submit"]')).toBeNull();
    dialog.dispatchEvent(new Event('close'));
    label('Edit SURVEYOR')!.click();
    fixture.detectChanges();
    expect(dialog.querySelector<HTMLInputElement>('#role-name')!.disabled).toBe(false);
    expect(dialog.querySelector('button[type="submit"]')).not.toBeNull();
  });

  it('does not ask whether a new role is active, but does when one is changed', async () => {
    const { el, fixture, press, label } = await setup();
    const active = () => el.querySelector('input[formcontrolname="active"]');
    press('Add role');
    expect(active()).toBeNull();
    el.querySelector('dialog')!.dispatchEvent(new Event('close'));
    label('Edit SURVEYOR')!.click();
    fixture.detectChanges();
    expect(active()).not.toBeNull();
  });
});
