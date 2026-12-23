import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MasterDataService } from './master-data.service';

describe('MasterDataService', () => {
  let masterData: MasterDataService;
  let http: HttpTestingController;
  const API = '/api/v1/master-data';
  const values = { businessName: 'Survey status', technicalName: 'survey_status' };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    masterData = TestBed.inject(MasterDataService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('lists a page of the fields, and every field for the picker', () => {
    void masterData.fields({ q: 'pr', limit: 25, offset: 50 });
    const list = http.expectOne((r) => r.url === `${API}/fields`);
    expect(list.request.method).toBe('GET');
    expect(list.request.params.get('q')).toBe('pr');
    expect(list.request.params.get('limit')).toBe('25');
    expect(list.request.params.get('offset')).toBe('50');
    list.flush({ rows: [], total: 0 });
    void masterData.fieldChoices();
    http.expectOne({ method: 'GET', url: `${API}/fields/choices` }).flush([]);
  });

  it('creates a field with its code', () => {
    void masterData.createField({ code: 'SURVEY.STATUS', ...values });
    const request = http.expectOne(`${API}/fields`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ code: 'SURVEY.STATUS', ...values });
    request.flush(null);
  });

  it('changes and deletes a field by its code, escaped for the address', () => {
    void masterData.updateField('A/B', values);
    const update = http.expectOne(`${API}/fields/A%2FB`);
    expect(update.request.method).toBe('PATCH');
    expect(update.request.body).toEqual(values);
    update.flush(null);

    void masterData.removeField('A/B');
    http.expectOne({ method: 'DELETE', url: `${API}/fields/A%2FB` }).flush(null);
  });

  it('lists the code values of one field', () => {
    void masterData.codeValues('GIS001', { q: 'pr', limit: 25, offset: 50 });
    const list = http.expectOne((r) => r.url === `${API}/code-values`);
    expect(list.request.method).toBe('GET');
    expect(list.request.params.get('q')).toBe('pr');
    expect(list.request.params.get('limit')).toBe('25');
    expect(list.request.params.get('offset')).toBe('50');
    expect(list.request.params.get('field')).toBe('GIS001');
    list.flush({ rows: [], total: 0 });
  });

  it('creates a code value under its field', () => {
    void masterData.createCodeValue({ fieldCode: 'GIS001', code: 'A', value: 'Alpha' });
    const request = http.expectOne(`${API}/code-values`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ fieldCode: 'GIS001', code: 'A', value: 'Alpha' });
    request.flush({ id: 3 });
  });

  it('changes only the value of a code value, and deletes it by id', () => {
    void masterData.updateCodeValue(3, 'Alpha 2');
    const update = http.expectOne(`${API}/code-values/3`);
    expect(update.request.method).toBe('PATCH');
    expect(update.request.body).toEqual({ value: 'Alpha 2' });
    update.flush(null);

    void masterData.removeCodeValue(3);
    http.expectOne({ method: 'DELETE', url: `${API}/code-values/3` }).flush(null);
  });
});
