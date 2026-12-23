import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { UsersService } from './users.service';

describe('UsersService', () => {
  let users: UsersService;
  let http: HttpTestingController;
  const fields = { fullName: 'Ravi Kumar', mobile: '9876543210' };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    users = TestBed.inject(UsersService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('reads one page of the users that match a search', async () => {
    const list = users.list({ q: 'ravi', limit: 10, offset: 20 });
    const request = http.expectOne((r) => r.url === '/api/v1/users');
    expect(request.request.method).toBe('GET');
    expect(request.request.params.toString()).toBe('q=ravi&limit=10&offset=20');
    request.flush({ rows: [], total: 0 });
    expect(await list).toEqual({ rows: [], total: 0 });
  });

  it('creates a user with a username and a first password', async () => {
    const created = users.create({
      ...fields,
      username: 'ravi.kumar',
      password: 'First-Pass#2026',
    });
    const request = http.expectOne('/api/v1/users');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      ...fields,
      username: 'ravi.kumar',
      password: 'First-Pass#2026',
    });
    request.flush({ id: 7 });
    expect(await created).toEqual({ id: 7 });
  });

  it('changes the profile fields of one user', () => {
    void users.update(7, fields);
    const request = http.expectOne('/api/v1/users/7');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual(fields);
    request.flush(null);
  });

  it('activates and deactivates instead of deleting', () => {
    void users.setActive(7, false);
    http.expectOne({ method: 'POST', url: '/api/v1/users/7/deactivate' }).flush(null);
    void users.setActive(7, true);
    http.expectOne({ method: 'POST', url: '/api/v1/users/7/activate' }).flush(null);
  });

  it('sets a temporary password', () => {
    void users.resetPassword(7, 'Temp-Pass#2026x');
    const request = http.expectOne('/api/v1/users/7/reset-password');
    expect(request.request.body).toEqual({ password: 'Temp-Pass#2026x' });
    request.flush(null);
  });
});
