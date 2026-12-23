import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { DataAssignmentService } from './data-assignment.service';

describe('DataAssignmentService', () => {
  let service: DataAssignmentService;
  let http: HttpTestingController;
  const API = '/api/v1/data-assignments';

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(DataAssignmentService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('reads the assignments and what the form offers', () => {
    void service.list({ q: 'asha', limit: 10, offset: 0, node: 3 });
    const list = http.expectOne((r) => r.method === 'GET' && r.url === API);
    expect(list.request.params.toString()).toBe('q=asha&limit=10&offset=0&node=3');
    list.flush({ rows: [], total: 0 });
    void service.options();
    http.expectOne({ method: 'GET', url: `${API}/options` }).flush({ users: [], nodes: [] });
  });

  it('assigns a user to a place', () => {
    void service.assign(7, 3);
    const request = http.expectOne({ method: 'POST', url: API });
    expect(request.request.body).toEqual({ userId: 7, nodeCd: 3 });
    request.flush({ id: 1 });
  });

  it('ends an assignment', () => {
    void service.end(5);
    http.expectOne({ method: 'POST', url: `${API}/5/end` }).flush(null);
  });
});
