import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { RolesService } from './roles.service';

describe('RolesService', () => {
  let roles: RolesService;
  let http: HttpTestingController;
  const ROLES = '/api/v1/roles';
  const ASSIGNMENTS = '/api/v1/role-assignments';
  const values = {
    name: 'Surveyor',
    description: '',
    active: true,
    permissions: ['gis_file.VIEW'],
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    roles = TestBed.inject(RolesService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('lists the roles and everything a role can be allowed', () => {
    void roles.roles({ q: 'pr', limit: 25, offset: 50 });
    const list = http.expectOne((r) => r.url === ROLES);
    expect(list.request.method).toBe('GET');
    expect(list.request.params.get('q')).toBe('pr');
    expect(list.request.params.get('limit')).toBe('25');
    expect(list.request.params.get('offset')).toBe('50');
    list.flush({ rows: [], total: 0 });
    void roles.permissions();
    http.expectOne({ method: 'GET', url: `${ROLES}/permissions` }).flush([]);
  });

  it('creates a role with its code and permissions', () => {
    void roles.createRole({ code: 'SURVEYOR', ...values });
    const request = http.expectOne({ method: 'POST', url: ROLES });
    expect(request.request.body).toEqual({ code: 'SURVEYOR', ...values });
    request.flush({ id: 12 });
  });

  it('changes a role without its code, and deletes it by id', () => {
    void roles.updateRole(12, values);
    const update = http.expectOne({ method: 'PATCH', url: `${ROLES}/12` });
    expect(update.request.body).toEqual(values);
    update.flush(null);

    void roles.removeRole(12);
    http.expectOne({ method: 'DELETE', url: `${ROLES}/12` }).flush(null);
  });

  it('lists the assignments and what the form offers', () => {
    void roles.assignments({ q: '', limit: 1, offset: 0, status: 'REVOKED', userId: 4 });
    const list = http.expectOne((r) => r.url === ASSIGNMENTS && r.method === 'GET');
    expect(list.request.params.toString()).toBe('q=&limit=1&offset=0&status=REVOKED&userId=4');
    list.flush({ rows: [], total: 0 });
    void roles.assignmentOptions();
    http.expectOne({ method: 'GET', url: `${ASSIGNMENTS}/options` }).flush({});
  });

  it('gives a role to a user at a place', () => {
    const request = {
      userId: 4,
      roleId: 12,
      reason: 'New engineer',
    };
    void roles.assign(request);
    const sent = http.expectOne({ method: 'POST', url: ASSIGNMENTS });
    expect(sent.request.body).toEqual(request);
    sent.flush({ id: 1 });
  });

  it('revokes an assignment with its reason', () => {
    void roles.revokeAssignment(9, 'Transferred');
    const revoke = http.expectOne({ method: 'POST', url: `${ASSIGNMENTS}/9/revoke` });
    expect(revoke.request.body).toEqual({ reason: 'Transferred' });
    revoke.flush(null);
  });

  it('reads the users who hold a role', () => {
    void roles.roleUsers(3, { q: 'ravi', limit: 10, offset: 20 });
    const users = http.expectOne((r) => r.method === 'GET' && r.url === `${ROLES}/3/users`);
    expect(users.request.params.toString()).toBe('q=ravi&limit=10&offset=20');
    users.flush({ rows: [], total: 0 });
  });

  it('reads the access review and what the roles of a user allow', () => {
    void roles.accessReview({ q: '', limit: 10, offset: 0, unused: true });
    const review = http.expectOne((r) => r.method === 'GET' && r.url === '/api/v1/access-review');
    expect(review.request.params.get('unused')).toBe('true');
    review.flush({ rows: [], total: 0 });
    void roles.effectiveAccess(7);
    http.expectOne({ method: 'GET', url: '/api/v1/access-review/7/effective' }).flush([]);
  });
});
