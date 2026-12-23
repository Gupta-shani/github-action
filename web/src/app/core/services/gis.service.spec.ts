import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { GIS_API, GisService } from './gis.service';

describe('GisService', () => {
  let gis: GisService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    gis = TestBed.inject(GisService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('reads the saved files, the layers and the basemaps', () => {
    void gis.datasets();
    http.expectOne({ method: 'GET', url: `${GIS_API}/datasets` }).flush([]);
    void gis.layers();
    http.expectOne({ method: 'GET', url: `${GIS_API}/layers` }).flush([]);
    void gis.basemaps();
    http.expectOne({ method: 'GET', url: `${GIS_API}/basemaps` }).flush([]);
    void gis.allBasemaps({ q: 'pr', limit: 25, offset: 50 });
    const list = http.expectOne((r) => r.url === `${GIS_API}/basemaps/all`);
    expect(list.request.method).toBe('GET');
    expect(list.request.params.get('q')).toBe('pr');
    expect(list.request.params.get('limit')).toBe('25');
    expect(list.request.params.get('offset')).toBe('50');
    list.flush({ rows: [], total: 0 });
    void gis.basemapsTaken();
    http
      .expectOne({ method: 'GET', url: `${GIS_API}/basemaps/taken` })
      .flush({ codes: [], maxOrder: 0 });
  });

  it('reads a page of the GIS files screen by zone and words, and its zones', () => {
    void gis.searchDatasets({ q: 'pr', limit: 25, offset: 50, zoneCd: 2 });
    const list = http.expectOne((r) => r.url === `${GIS_API}/datasets/search`);
    expect(list.request.method).toBe('GET');
    expect(list.request.params.get('q')).toBe('pr');
    expect(list.request.params.get('limit')).toBe('25');
    expect(list.request.params.get('offset')).toBe('50');
    expect(list.request.params.get('zoneCd')).toBe('2');
    list.flush({ rows: [], total: 0 });
    void gis.datasetZones();
    http.expectOne({ method: 'GET', url: `${GIS_API}/datasets/zones` }).flush([]);
  });

  it('asks for the nodes a permission holds on', () => {
    void gis.nodes('gis_file.CREATE');
    const request = http.expectOne((r) => r.url === `${GIS_API}/datasets/nodes`);
    expect(request.request.params.get('permission')).toBe('gis_file.CREATE');
    request.flush([]);
  });

  it('uploads the fields first and the file last', () => {
    gis
      .upload({ name: 'Roads', nodeCd: 10, villageIds: [3, 5] }, new Blob(['x']), 'roads.zip')
      .subscribe();
    const request = http.expectOne(`${GIS_API}/datasets`);
    const form = request.request.body as FormData;
    expect(request.request.method).toBe('POST');
    expect([...form.keys()]).toEqual(['name', 'nodeCd', 'villageIds', 'file']);
    expect(form.get('villageIds')).toBe('3,5');
    expect((form.get('file') as File).name).toBe('roads.zip');
    request.flush({ id: 1 });
  });

  it('changes the details of a saved dataset and deletes it', () => {
    void gis.update(4, { name: 'Roads', nodeCd: 10, villageIds: [3] });
    const patch = http.expectOne({ method: 'PATCH', url: `${GIS_API}/datasets/4` });
    expect(patch.request.body).toEqual({ name: 'Roads', nodeCd: 10, villageIds: [3] });
    patch.flush(null);
    void gis.remove(4);
    http.expectOne({ method: 'DELETE', url: `${GIS_API}/datasets/4` }).flush(null);
  });

  it('reads the villages, their choices and the tehsils, and restores a village file', () => {
    void gis.villages({ q: 'pr', limit: 25, offset: 50 });
    const list = http.expectOne((r) => r.url === `${GIS_API}/villages`);
    expect(list.request.method).toBe('GET');
    expect(list.request.params.get('q')).toBe('pr');
    expect(list.request.params.get('limit')).toBe('25');
    expect(list.request.params.get('offset')).toBe('50');
    list.flush({ rows: [], total: 0 });
    void gis.villageChoices();
    http.expectOne({ method: 'GET', url: `${GIS_API}/villages/choices` }).flush([]);
    void gis.tehsils();
    http.expectOne({ method: 'GET', url: `${GIS_API}/villages/tehsils` }).flush([]);
    void gis.restoreVillageFile(7);
    http
      .expectOne({ method: 'POST', url: `${GIS_API}/villages/7/restore-file` })
      .flush({ fileId: 9 });
  });

  it('adds a village with its file, changes one without a file and deletes it', () => {
    void gis.saveVillage(
      null,
      { tehsilCode: 'Malihabad', name: 'Rampur', description: '' },
      { data: new Blob(['x']), name: 'rampur.kml' },
    );
    const added = http.expectOne({ method: 'POST', url: `${GIS_API}/villages` });
    expect([...(added.request.body as FormData).keys()]).toEqual(['tehsilCode', 'name', 'file']);
    added.flush({ id: 7 });
    void gis.saveVillage(
      7,
      { tehsilCode: 'Malihabad', name: 'Rampur', description: 'Old name Ramgarh' },
      null,
    );
    const changed = http.expectOne({ method: 'PUT', url: `${GIS_API}/villages/7` });
    expect([...(changed.request.body as FormData).keys()]).toEqual([
      'tehsilCode',
      'name',
      'description',
    ]);
    changed.flush(null);
    void gis.removeVillage(7);
    http.expectOne({ method: 'DELETE', url: `${GIS_API}/villages/7` }).flush(null);
  });

  it('adds a basemap without an id and changes one with it', () => {
    const basemap = { code: 'osm', name: 'Streets' } as Parameters<GisService['saveBasemap']>[1];
    void gis.saveBasemap(null, basemap);
    http.expectOne({ method: 'POST', url: `${GIS_API}/basemaps` }).flush({ id: 1 });
    void gis.saveBasemap(1, basemap);
    http.expectOne({ method: 'PUT', url: `${GIS_API}/basemaps/1` }).flush({ id: 1 });
    void gis.removeBasemap(1);
    http.expectOne({ method: 'DELETE', url: `${GIS_API}/basemaps/1` }).flush(null);
  });

  it('saves the layer order', () => {
    void gis.reorder([3, 1, 2]);
    const order = http.expectOne(`${GIS_API}/layers/order`);
    expect(order.request.body).toEqual({ layerIds: [3, 1, 2] });
    order.flush(null);
  });

  it('asks for a page of features with the sort, the search and the filters', () => {
    const filters = [{ attribute: 'name', op: 'contains', value: 'pur' }];
    void gis.features(3, {
      limit: 50,
      offset: 100,
      sort: 'name',
      descending: true,
      search: 'kan',
      filters,
    } as Parameters<GisService['features']>[1]);
    const { params } = http.expectOne((r) => r.url === `${GIS_API}/layers/3/features`).request;
    expect(params.get('limit')).toBe('50');
    expect(params.get('offset')).toBe('100');
    expect(params.get('sort')).toBe('name');
    expect(params.get('dir')).toBe('desc');
    expect(params.get('search')).toBe('kan');
    expect(JSON.parse(params.get('filters')!)).toEqual(filters);
    http.verify({ ignoreCancelled: true });
    http.match(() => true).forEach((r) => r.flush({ rows: [], total: 0 }));
  });

  it('reads one feature of a layer', () => {
    void gis.feature(3, 9);
    http.expectOne({ method: 'GET', url: `${GIS_API}/layers/3/features/9` }).flush({});
  });
});
