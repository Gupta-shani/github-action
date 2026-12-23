import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { PoliciesService } from './policies.service';

describe('PoliciesService', () => {
  let policies: PoliciesService;
  let http: HttpTestingController;
  const API = '/api/v1/policies';

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    policies = TestBed.inject(PoliciesService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('lists the policies and what the forms offer', () => {
    void policies.list({ q: 'pr', limit: 25, offset: 50, id: 9 });
    const list = http.expectOne((r) => r.url === API);
    expect(list.request.method).toBe('GET');
    expect(list.request.params.get('q')).toBe('pr');
    expect(list.request.params.get('limit')).toBe('25');
    expect(list.request.params.get('offset')).toBe('50');
    expect(list.request.params.get('id')).toBe('9');
    list.flush({ rows: [], total: 0 });
    void policies.options();
    http.expectOne({ method: 'GET', url: `${API}/options` }).flush({});
  });

  it('creates a policy with what it is aimed at', () => {
    const policy = {
      code: 'NIGHT',
      name: 'No night exports',
      description: '',
      effect: 'DENY' as const,
      permission: 'gis_file.EXPORT',
    };
    void policies.create(policy);
    const request = http.expectOne({ method: 'POST', url: API });
    expect(request.request.body).toEqual(policy);
    request.flush({ id: 9 });
  });

  it('saves a new version under its policy', () => {
    const version = {
      condition: { attr: 'env.hour_of_day', op: 'lt', value: 6 },
      maskColumns: ['mobile'],
      maxRows: 500,
      reason: 'Night rule',
    };
    void policies.addVersion(9, version);
    const request = http.expectOne({ method: 'POST', url: `${API}/9/versions` });
    expect(request.request.body).toEqual(version);
    request.flush({ id: 30, no: 1 });
  });

  it('switches a policy off with the reason', () => {
    void policies.retire(30, 'No longer needed');
    const retire = http.expectOne({ method: 'POST', url: `${API}/versions/30/retire` });
    expect(retire.request.body).toEqual({ reason: 'No longer needed' });
    retire.flush(null);
  });
});
