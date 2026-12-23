import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AccessService } from './access.service';

describe('AccessService', () => {
  let access: AccessService;
  let http: HttpTestingController;
  const API = '/api/v1/access';

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    access = TestBed.inject(AccessService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('lists, creates, changes and deletes actions', () => {
    void access.actions({ q: 'pr', limit: 25, offset: 50 });
    const list = http.expectOne((r) => r.url === `${API}/actions`);
    expect(list.request.method).toBe('GET');
    expect(list.request.params.get('q')).toBe('pr');
    expect(list.request.params.get('limit')).toBe('25');
    expect(list.request.params.get('offset')).toBe('50');
    list.flush({ rows: [], total: 0 });

    void access.createAction({ code: 'PRINT', name: 'Print', active: true });
    const create = http.expectOne({ method: 'POST', url: `${API}/actions` });
    expect(create.request.body).toEqual({ code: 'PRINT', name: 'Print', active: true });
    create.flush({ id: 7 });

    void access.updateAction(7, { name: 'Print 2', active: false });
    const update = http.expectOne({ method: 'PATCH', url: `${API}/actions/7` });
    expect(update.request.body).toEqual({ name: 'Print 2', active: false });
    update.flush(null);

    void access.removeAction(7);
    http.expectOne({ method: 'DELETE', url: `${API}/actions/7` }).flush(null);
  });

  it('lists, creates, changes and deletes resources', () => {
    const values = {
      name: 'Parcels',
      description: '',
      active: true,
    };
    void access.resources({ q: 'pr', limit: 25, offset: 50, id: 3 });
    const list = http.expectOne((r) => r.url === `${API}/resources`);
    expect(list.request.method).toBe('GET');
    expect(list.request.params.get('q')).toBe('pr');
    expect(list.request.params.get('limit')).toBe('25');
    expect(list.request.params.get('offset')).toBe('50');
    expect(list.request.params.get('id')).toBe('3');
    list.flush({ rows: [], total: 0 });
    void access.resourceChoices();
    http.expectOne({ method: 'GET', url: `${API}/resources/choices` }).flush([]);

    void access.createResource({ code: 'parcel', ...values });
    const create = http.expectOne({ method: 'POST', url: `${API}/resources` });
    expect(create.request.body).toEqual({ code: 'parcel', ...values });
    create.flush({ id: 3 });

    void access.updateResource(3, values);
    const update = http.expectOne({ method: 'PATCH', url: `${API}/resources/3` });
    expect(update.request.body).toEqual(values);
    update.flush(null);

    void access.removeResource(3);
    http.expectOne({ method: 'DELETE', url: `${API}/resources/3` }).flush(null);
  });

  it('lists, creates, changes and deletes permissions', () => {
    const values = { description: 'Print parcels', active: true };
    void access.permissions({ q: 'pr', limit: 25, offset: 50, resourceId: 4 });
    const list = http.expectOne((r) => r.url === `${API}/permissions`);
    expect(list.request.method).toBe('GET');
    expect(list.request.params.get('q')).toBe('pr');
    expect(list.request.params.get('limit')).toBe('25');
    expect(list.request.params.get('offset')).toBe('50');
    expect(list.request.params.get('resourceId')).toBe('4');
    list.flush({ rows: [], total: 0 });
    void access.permissionChoices();
    http
      .expectOne({ method: 'GET', url: `${API}/permissions/choices` })
      .flush({ resources: [], actions: [] });

    void access.createPermission({ resourceId: 3, actionId: 7, ...values });
    const create = http.expectOne({ method: 'POST', url: `${API}/permissions` });
    expect(create.request.body).toEqual({ resourceId: 3, actionId: 7, ...values });
    create.flush({ id: 40 });

    void access.updatePermission(40, values);
    const update = http.expectOne({ method: 'PATCH', url: `${API}/permissions/40` });
    expect(update.request.body).toEqual(values);
    update.flush(null);

    void access.removePermission(40);
    http.expectOne({ method: 'DELETE', url: `${API}/permissions/40` }).flush(null);
  });
});
