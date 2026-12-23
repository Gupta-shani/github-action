import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { HierarchyService } from './hierarchy.service';

describe('HierarchyService', () => {
  let hierarchy: HierarchyService;
  let http: HttpTestingController;
  const node = { name: 'Lucknow', nodeType: 'DISTRICT' };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    hierarchy = TestBed.inject(HierarchyService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('reads the authority and zones, and a page of the schemes of a zone by words', () => {
    void hierarchy.top();
    http.expectOne({ method: 'GET', url: '/api/v1/hierarchy/nodes/top' }).flush([]);
    void hierarchy.projects({ q: 'pr', limit: 25, offset: 50, zoneCd: 2 });
    const list = http.expectOne((r) => r.url === '/api/v1/hierarchy/nodes/projects');
    expect(list.request.method).toBe('GET');
    expect(list.request.params.get('q')).toBe('pr');
    expect(list.request.params.get('limit')).toBe('25');
    expect(list.request.params.get('offset')).toBe('50');
    expect(list.request.params.get('zoneCd')).toBe('2');
    list.flush({ rows: [], total: 0 });
  });

  it('asks for the top level without a parent, and for the children of a node with one', () => {
    void hierarchy.list();
    const top = http.expectOne((r) => r.url === '/api/v1/hierarchy/nodes');
    expect(top.request.params.has('parent')).toBe(false);
    top.flush({ path: [], nodes: [], level: 0 });

    void hierarchy.list(12);
    const children = http.expectOne((r) => r.url === '/api/v1/hierarchy/nodes');
    expect(children.request.params.get('parent')).toBe('12');
    children.flush({ path: [], nodes: [], level: 1 });
  });

  it('creates a node under its parent', async () => {
    const created = hierarchy.create({ ...node, parentCd: 12 });
    const request = http.expectOne('/api/v1/hierarchy/nodes');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ ...node, parentCd: 12 });
    request.flush({ cd: 40 });
    expect(await created).toEqual({ cd: 40 });
  });

  it('changes a node by its code', () => {
    void hierarchy.update(40, node);
    const request = http.expectOne('/api/v1/hierarchy/nodes/40');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual(node);
    request.flush(null);
  });

  it('deactivates instead of deleting', () => {
    void hierarchy.deactivate(40);
    http.expectOne({ method: 'POST', url: '/api/v1/hierarchy/nodes/40/deactivate' }).flush(null);
  });
});
