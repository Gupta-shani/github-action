import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import type { Resource } from '../services/access.service';
import { Resources } from './resources';

const API = '/api/v1/access/resources';
const resource = (values: Partial<Resource>): Resource => ({
  id: 4,
  code: 'gis_file',
  name: 'GIS files',
  description: 'Uploaded files',
  system: false,
  active: true,
  permissions: 5,
  ...values,
});
const ROWS = [
  resource({}),
  resource({
    id: 9,
    code: 'parcel',
    name: 'Parcels',
    description: null,
    permissions: 0,
    active: false,
  }),
  resource({
    id: 11,
    code: 'user_admin',
    name: 'Users',
    description: null,
    system: true,
    permissions: 0,
  }),
];
const ALL = ['VIEW', 'CREATE', 'UPDATE', 'DELETE'].map((a) => `resource_admin.${a}`);

describe('Resources page', () => {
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
    const fixture = TestBed.createComponent(Resources);
    fixture.detectChanges();
    http
      .expectOne((r) => r.method === 'GET' && r.url === API)
      .flush({ rows: ROWS, total: ROWS.length });
    http.expectOne(`${API}/choices`).flush(ROWS);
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

  it('lists the resources with their description and how many mappings each has', async () => {
    const { el } = await setup();
    const rows = [...el.querySelectorAll('tbody tr')].map((tr) =>
      [...tr.querySelectorAll('td')]
        .slice(0, 5)
        .map((td) => td.textContent!.replace(/\s+/g, ' ').trim()),
    );
    expect(rows).toEqual([
      ['gis_file', 'GIS files', 'Uploaded files', '5', 'Active'],
      ['parcel', 'Parcels', '-', '0', 'Inactive'],
      ['user_admin', 'Users System', '-', '0', 'Active'],
    ]);
  });

  it('names the count of mapped actions in its column head', async () => {
    const { el } = await setup();
    const heads = [...el.querySelectorAll('thead th')].map((th) => th.textContent?.trim());
    expect(heads).toContain('Action Mapped');
    expect(heads).not.toContain('Mappings');
  });

  it('searches on the server once typing pauses, and links to the resource action mapping screen', async () => {
    const { http, el, set, settle } = await setup();
    set('resource-search', 'parc');
    set('resource-search', 'parcel');
    http.expectNone((r) => r.url === API);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const page = http.expectOne((r) => r.url === API);
    expect([page.request.params.get('q'), page.request.params.get('offset')]).toEqual([
      'parcel',
      '0',
    ]);
    page.flush({ rows: [ROWS[1]!], total: 1 });
    await settle();
    expect(el.querySelectorAll('tbody tr').length).toBe(1);
    expect(el.querySelector('a[href="/users/resource-action-mapping"]')).not.toBeNull();
  });

  it('filters by the screen picked, together with the search, on the server', async () => {
    const { http, el, set, settle } = await setup();
    const names = () =>
      [...el.querySelectorAll('tbody tr')]
        .filter((tr) => tr.querySelectorAll('td').length > 1)
        .map((tr) => tr.querySelectorAll('td')[1]!.textContent!.trim());
    const options = [...el.querySelectorAll<HTMLOptionElement>('#resource-screen option')].map(
      (o) => o.textContent?.trim(),
    );
    expect(options).toEqual([
      'All screens',
      'GIS files (gis_file)',
      'Parcels (parcel)',
      'Users (user_admin)',
    ]);
    set('resource-screen', '9', 'change');
    const one = http.expectOne((r) => r.url === API);
    expect(one.request.params.get('id')).toBe('9');
    one.flush({ rows: [ROWS[1]!], total: 1 });
    await settle();
    expect(names()).toEqual(['Parcels']);
    set('resource-search', 'gis');
    await new Promise((resolve) => setTimeout(resolve, 300));
    const both = http.expectOne((r) => r.url === API);
    expect([both.request.params.get('id'), both.request.params.get('q')]).toEqual(['9', 'gis']);
    both.flush({ rows: [], total: 0 });
    await settle();
    expect(names()).toEqual([]);
  });

  it('offers delete only for a resource with no mappings', async () => {
    const { label } = await setup();
    expect(label('Delete gis_file').exists).toBe(false);
    expect(label('Delete parcel').exists).toBe(true);
  });

  it('marks the screens of the portal as System: no Delete, and the Active box cannot be changed', async () => {
    const { el, label } = await setup();
    const rows = [...el.querySelectorAll('tbody tr')].map((tr) =>
      tr.textContent!.replace(/\s+/g, ' '),
    );
    expect(rows[2]).toContain('System');
    expect(rows[0]).not.toContain('System');
    expect(label('Delete user_admin').exists).toBe(false);
    label('Edit user_admin').click();
    const active = el.querySelector<HTMLInputElement>('input[formcontrolname="active"]')!;
    expect(active.disabled).toBe(true);
    expect(el.querySelector('dialog')!.textContent).toContain(
      'A screen of the portal stays active',
    );
  });

  it('asks only for code, name and description, and needs the code and the name', async () => {
    const { http, el, press, set } = await setup();
    press('Add resource');
    const fields = [...el.querySelectorAll('dialog input')].map((input) => input.id);
    expect(fields).toEqual(['resource-code', 'resource-name', 'resource-description']);
    press('Create', 'dialog');
    http.expectNone({ method: 'POST', url: API });
    expect(el.querySelector('dialog')!.textContent).toContain('Enter the name.');
    set('resource-code', 'village_record');
    set('resource-name', 'Village records');
    press('Create', 'dialog');
    const request = http.expectOne({ method: 'POST', url: API });
    expect(request.request.body).toEqual({
      code: 'village_record',
      name: 'Village records',
      description: '',
      active: true,
    });
    request.flush({ id: 12 });
  });

  it('changes a resource without letting its code be changed', async () => {
    const { http, el, press, set, label } = await setup();
    label('Edit gis_file').click();
    expect(el.querySelector<HTMLInputElement>('#resource-code')!.disabled).toBe(true);
    set('resource-description', 'Files on the map');
    press('Update', 'dialog');
    const request = http.expectOne({ method: 'PATCH', url: `${API}/4` });
    expect(request.request.body).toEqual({
      name: 'GIS files',
      description: 'Files on the map',
      active: true,
    });
    request.flush(null);
  });

  it('asks before deleting', async () => {
    const { http, press, label } = await setup();
    label('Delete parcel').click();
    http.expectNone({ method: 'DELETE', url: `${API}/9` });
    press('Delete', 'dialog');
    http.expectOne({ method: 'DELETE', url: `${API}/9` }).flush(null);
  });

  it('does not ask whether a new resource is active, but does when one is changed', async () => {
    const { el, press, label } = await setup();
    const active = () => el.querySelector('input[formcontrolname="active"]');
    press('Add resource');
    expect(active()).toBeNull();
    el.querySelector('dialog')!.dispatchEvent(new Event('close'));
    label('Edit gis_file').click();
    expect(active()).not.toBeNull();
  });
});
