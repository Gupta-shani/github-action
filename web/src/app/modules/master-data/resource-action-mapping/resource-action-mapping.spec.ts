import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import type { CatalogPermission } from '../services/access.service';
import { ResourceActionMapping } from './resource-action-mapping';

const API = '/api/v1/access';
const permission = (values: Partial<CatalogPermission>): CatalogPermission => ({
  id: 20,
  code: 'gis_file.VIEW',
  description: 'View GIS files on the map',
  resourceId: 4,
  resource: 'gis_file',
  action: 'VIEW',
  active: true,
  system: false,
  roles: 4,
  policies: 1,
  ...values,
});
const ROWS = [
  permission({}),
  permission({
    id: 21,
    code: 'gis_file.EXPORT',
    description: null,
    action: 'EXPORT',
    roles: 2,
    policies: 0,
  }),
  permission({
    id: 30,
    code: 'parcel.VIEW',
    description: null,
    resourceId: 9,
    resource: 'parcel',
    roles: 0,
    policies: 0,
    active: false,
  }),
  permission({
    id: 31,
    code: 'user_admin.DELETE',
    description: null,
    resourceId: 12,
    resource: 'user_admin',
    action: 'DELETE',
    system: true,
    roles: 0,
    policies: 0,
  }),
];
const RESOURCES = [
  { id: 4, code: 'gis_file', name: 'GIS files', system: false },
  { id: 9, code: 'parcel', name: 'Parcels', system: false },
  { id: 12, code: 'user_admin', name: 'Users', system: true },
];
/** The active actions: the only ones the server offers for a new mapping. */
const ACTIONS = [
  { id: 1, code: 'VIEW', name: 'View', system: true },
  { id: 5, code: 'EXPORT', name: 'Export', system: true },
];
const ALL = ['VIEW', 'CREATE', 'UPDATE', 'DELETE'].map((a) => `resource_action_mapping_admin.${a}`);

describe('Resource Action Mapping page', () => {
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
        provideRouter([]),
        { provide: AuthService, useValue: { can: (p: string) => permissions.includes(p) } },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(ResourceActionMapping);
    fixture.detectChanges();
    const page = http.expectOne((r) => r.url === `${API}/permissions`);
    expect([page.request.params.get('limit'), page.request.params.get('offset')]).toEqual([
      '25',
      '0',
    ]);
    page.flush({ rows: ROWS, total: ROWS.length });
    http.expectOne(`${API}/permissions/choices`).flush({ resources: RESOURCES, actions: ACTIONS });
    // The list may wait for several answers; a turn of the event loop lets all arrive before the page is checked.
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve));
      await fixture.whenStable();
      fixture.detectChanges();
    };
    await settle();
    const el = fixture.nativeElement as HTMLElement;
    const press = (text: string, scope = '') => {
      [...el.querySelectorAll<HTMLButtonElement>(`${scope} button`)]
        .find((button) => button.textContent?.trim() === text)!
        .click();
      fixture.detectChanges();
    };
    const set = (id: string, value: string, event = 'input') => {
      const input = el.querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`)!;
      input.value = value;
      input.dispatchEvent(new Event(event));
      fixture.detectChanges();
    };
    const label = (text: string) => {
      const button = el.querySelector<HTMLButtonElement>(`button[aria-label="${text}"]`);
      return {
        exists: button !== null,
        click: () => {
          button!.click();
          fixture.detectChanges();
        },
      };
    };
    return { http, fixture, el, press, set, label, settle };
  }

  it('lists the mappings with how many policies use each, and no roles column', async () => {
    const { el } = await setup();
    const rows = [...el.querySelectorAll('tbody tr')].map((tr) =>
      [...tr.querySelectorAll('td')].map((td) => td.textContent!.replace(/\s+/g, ' ').trim()),
    );
    expect(rows[0]!.slice(0, 4)).toEqual([
      'gis_file.VIEW',
      'View GIS files on the map',
      '1',
      'Active',
    ]);
    expect(rows[2]!.slice(0, 4)).toEqual(['parcel.VIEW', '-', '0', 'Inactive']);
    expect(el.querySelector('thead')!.textContent).not.toContain('Name');
    expect(el.querySelector('thead')!.textContent).not.toContain('Given to roles');
  });

  it('asks the server for the permissions of one resource, from the first page', async () => {
    const { http, el, set, settle } = await setup();
    set('permission-filter', '9', 'change');
    const page = http.expectOne((r) => r.url === `${API}/permissions`);
    expect(page.request.params.get('resourceId')).toBe('9');
    expect(page.request.params.get('offset')).toBe('0');
    page.flush({ rows: ROWS.filter((row) => row.resourceId === 9), total: 1 });
    await settle();
    expect(el.querySelectorAll('tbody tr').length).toBe(1);
  });

  it('searches on the server once typing pauses, and shows the rows of the page', async () => {
    const { http, el, set, settle } = await setup();
    set('permission-search', 'expo');
    set('permission-search', 'export');
    http.expectNone((r) => r.url === `${API}/permissions`);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const page = http.expectOne((r) => r.url === `${API}/permissions`);
    expect(page.request.params.get('q')).toBe('export');
    page.flush({ rows: [ROWS[1]!], total: 1 });
    await settle();
    expect(el.querySelectorAll('tbody tr').length).toBe(1);
    expect(el.textContent).toContain('1–1 of 1');
  });

  it('offers delete only for a permission no role and no policy uses', async () => {
    const { label } = await setup();
    expect(label('Delete gis_file.VIEW').exists).toBe(false);
    expect(label('Delete gis_file.EXPORT').exists).toBe(false);
    expect(label('Delete parcel.VIEW').exists).toBe(true);
  });

  it('never offers to delete or switch off an action of a screen of the portal, even an unused one', async () => {
    const { el, label } = await setup();
    expect(label('Delete user_admin.DELETE').exists).toBe(false);
    label('Edit user_admin.DELETE').click();
    expect(el.querySelector<HTMLInputElement>('input[formcontrolname="active"]')!.disabled).toBe(
      true,
    );
    expect(el.querySelector('dialog')!.textContent).toContain(
      'An action of a screen of the portal stays active',
    );
  });

  it('adds an action to the resource that is shown, offering only active actions', async () => {
    const { http, el, press, set } = await setup();
    set('permission-filter', '9', 'change');
    http.expectOne((r) => r.url === `${API}/permissions`).flush({ rows: [], total: 0 });
    press('Add mapping');
    expect(el.querySelector<HTMLSelectElement>('#permission-resource')!.value).toBe('9');
    const actions = [...el.querySelectorAll<HTMLOptionElement>('#permission-action option')].map(
      (o) => o.value,
    );
    expect(actions).toEqual(['', '1', '5']);
    press('Create', 'dialog');
    http.expectNone({ method: 'POST', url: `${API}/permissions` });
    expect(el.querySelector('dialog')!.textContent).toContain('Select an action.');
    set('permission-action', '5', 'change');
    press('Create', 'dialog');
    const request = http.expectOne({ method: 'POST', url: `${API}/permissions` });
    expect(request.request.body).toEqual({
      resourceId: 9,
      actionId: 5,
      description: '',
      active: true,
    });
    request.flush({ id: 31 });
  });

  it('changes the description and makes a permission inactive, with a warning for the roles that have it', async () => {
    const { http, el, press, set, label } = await setup();
    label('Edit gis_file.EXPORT').click();
    expect(el.querySelector('#permission-resource')).toBeNull();
    expect(el.querySelector('#permission-name')).toBeNull();
    set('permission-description', 'Download GIS data');
    el.querySelector<HTMLInputElement>('dialog input[type="checkbox"]')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    press('Update', 'dialog');
    expect(el.querySelector('dialog')!.textContent).toContain('takes the permission from 2 roles');
    const request = http.expectOne({ method: 'PATCH', url: `${API}/permissions/21` });
    expect(request.request.body).toEqual({
      description: 'Download GIS data',
      active: false,
    });
    request.flush(null);
  });

  it('asks before deleting', async () => {
    const { http, press, label } = await setup();
    label('Delete parcel.VIEW').click();
    http.expectNone({ method: 'DELETE', url: `${API}/permissions/30` });
    press('Delete', 'dialog');
    http.expectOne({ method: 'DELETE', url: `${API}/permissions/30` }).flush(null);
  });

  it('does not ask whether a new mapping is active, but does when one is changed', async () => {
    const { el, press, label } = await setup();
    const active = () => el.querySelector('input[formcontrolname="active"]');
    press('Add mapping');
    expect(active()).toBeNull();
    el.querySelector('dialog')!.dispatchEvent(new Event('close'));
    label('Edit gis_file.EXPORT').click();
    expect(active()).not.toBeNull();
  });
});
