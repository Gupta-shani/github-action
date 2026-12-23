import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { authInterceptor } from './auth.interceptor';
import { AuthService } from './services/auth.service';
import { tab } from './tab-session';

describe('authInterceptor', () => {
  const askMock = vi.fn();
  function setup(refreshed: boolean) {
    const auth = {
      csrfToken: () => 'csrf',
      refresh: vi.fn(() => Promise.resolve(refreshed)),
    };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: AuthService, useValue: auth },
      ],
    });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    return {
      auth,
      navigate,
      client: TestBed.inject(HttpClient),
      http: TestBed.inject(HttpTestingController),
    };
  }
  beforeEach(() => askMock.mockReset());
  const turn = () => new Promise((resolve) => setTimeout(resolve));

  it('adds the CSRF token to a request that changes something, and to no read', () => {
    const { client, http } = setup(true);
    client.post('/api/v1/roles', {}).subscribe();
    const change = http.expectOne('/api/v1/roles');
    expect(change.request.headers.get('X-CSRF-Token')).toBe('csrf');
    change.flush({});
    client.get('/api/v1/users').subscribe();
    const read = http.expectOne('/api/v1/users');
    expect(read.request.headers.has('X-CSRF-Token')).toBe(false);
    read.flush([]);
  });

  it('leaves the sign-in requests without a CSRF token, but says which tab sends them', () => {
    const { client, http } = setup(true);
    client.post('/api/v1/auth/login', {}).subscribe();
    const request = http.expectOne('/api/v1/auth/login');
    expect(request.request.headers.has('X-CSRF-Token')).toBe(false);
    expect(request.request.headers.get('X-Tab-Id')).toBe(tab.id());
    request.flush({});
  });

  it('sends the tab id and the screen to the API only', () => {
    const { client, http } = setup(true);
    client.get('/api/v1/users').subscribe();
    const api = http.expectOne('/api/v1/users');
    expect(api.request.headers.get('X-Tab-Id')).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(api.request.headers.get('X-Screen')).toBe('Dashboard');
    api.flush([]);
    client.get('/assets/x.json').subscribe();
    const asset = http.expectOne('/assets/x.json');
    expect(asset.request.headers.has('X-Tab-Id')).toBe(false);
    expect(asset.request.headers.has('X-Screen')).toBe(false);
    asset.flush({});
  });

  it('passes a 401 from the session check on without refreshing, so a reload after the session ended is not stuck', () => {
    const { client, http, auth, navigate } = setup(false);
    let status = 0;
    client.get('/api/v1/session').subscribe({ error: (error) => (status = error.status) });
    http.expectOne('/api/v1/session').flush(null, { status: 401, statusText: 'Unauthorized' });
    expect(status).toBe(401);
    expect(auth.refresh).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('passes a refused CSRF token on without asking about the session', () => {
    const { client, http, auth } = setup(true);
    let status = 0;
    client.post('/api/v1/roles', {}).subscribe({ error: (error) => (status = error.status) });
    http
      .expectOne('/api/v1/roles')
      .flush({ code: 'CSRF_INVALID' }, { status: 403, statusText: 'Forbidden' });
    expect(status).toBe(403);
    expect(auth.refresh).not.toHaveBeenCalled();
  });

  it('asks the server about the session once on a 401 and sends the request again', async () => {
    const { client, http, auth } = setup(true);
    let answer: unknown;
    client.get('/api/v1/users').subscribe((body) => (answer = body));
    http.expectOne('/api/v1/users').flush(null, { status: 401, statusText: 'Unauthorized' });
    await turn();
    http.expectOne('/api/v1/users').flush(['ok']);
    expect(answer).toEqual(['ok']);
    expect(auth.refresh).toHaveBeenCalledTimes(1);
  });

  it('passes the 401 on when the session cannot be renewed, leaving the shell to say the session ended', async () => {
    const { client, http, navigate } = setup(false);
    let status = 0;
    client.get('/api/v1/users').subscribe({ error: (error) => (status = error.status) });
    http.expectOne('/api/v1/users').flush(null, { status: 401, statusText: 'Unauthorized' });
    await turn();
    expect(navigate).not.toHaveBeenCalled();
    expect(status).toBe(401);
  });

  it('passes any other failure on without renewing the session', () => {
    const { client, http, auth } = setup(true);
    let status = 0;
    client.get('/api/v1/users').subscribe({ error: (error) => (status = error.status) });
    http.expectOne('/api/v1/users').flush(null, { status: 403, statusText: 'Forbidden' });
    expect(status).toBe(403);
    expect(auth.refresh).not.toHaveBeenCalled();
  });
});
