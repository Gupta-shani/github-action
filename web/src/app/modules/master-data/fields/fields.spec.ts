import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../../core/services/auth.service';
import type { Field } from '../services/master-data.service';
import { Fields } from './fields';

const API = '/api/v1/master-data/fields';
const FIELD: Field = {
  id: 1,
  code: 'GIS001',
  businessName: 'Node type',
  technicalName: 'node_type',
  domainCode: null,
};
const ALL = ['field_admin.VIEW', 'field_admin.CREATE', 'field_admin.UPDATE', 'field_admin.DELETE'];

describe('Fields page', () => {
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
        { provide: AuthService, useValue: { can: (p: string) => permissions.includes(p) } },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(Fields);
    fixture.detectChanges();
    http.expectOne((r) => r.method === 'GET' && r.url === API).flush({ rows: [FIELD], total: 1 });
    const settle = async () => {
      await fixture.whenStable();
      fixture.detectChanges();
    };
    await settle();
    const el = fixture.nativeElement as HTMLElement;
    const press = (text: string, scope = '') =>
      [...el.querySelectorAll<HTMLButtonElement>(`${scope} button`)]
        .find((button) => button.textContent?.trim() === text)!
        .click();
    const type = (id: string, value: string) => {
      const input = el.querySelector<HTMLInputElement>(`#${id}`)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    return { http, fixture, el, press, type, settle };
  }

  it('lists the fields with a serial number', async () => {
    const { el } = await setup();
    const cells = [...el.querySelectorAll('tbody td')].map((cell) => cell.textContent?.trim());
    expect(cells.slice(0, 5)).toEqual(['1', 'GIS001', 'Node type', 'node_type', '-']);
  });

  it('offers no actions to a role that may only view', async () => {
    const { el } = await setup(['field_admin.VIEW']);
    expect(el.textContent).not.toContain('Add field');
    expect(el.querySelector('button[aria-label="Edit GIS001"]')).toBeNull();
    expect(el.querySelector('button[aria-label="Delete GIS001"]')).toBeNull();
  });

  it('does not send an incomplete field, and says what is missing', async () => {
    const { http, fixture, el, press } = await setup();
    press('Add field');
    fixture.detectChanges();
    press('Create', 'dialog');
    fixture.detectChanges();
    http.expectNone({ method: 'POST', url: API });
    expect(el.querySelector('dialog')!.textContent).toContain('Enter the business name.');
  });

  it('creates a field, then reloads the list', async () => {
    const { http, fixture, press, type, settle } = await setup();
    press('Add field');
    fixture.detectChanges();
    type('field-code', 'SURVEY.STATUS');
    type('technical-name', 'survey_status');
    type('business-name', 'Survey status');
    press('Create', 'dialog');
    const request = http.expectOne({ method: 'POST', url: API });
    expect(request.request.body).toEqual({
      code: 'SURVEY.STATUS',
      businessName: 'Survey status',
      technicalName: 'survey_status',
      domainCode: '',
    });
    request.flush(null);
    await settle();
    http.expectOne((r) => r.method === 'GET' && r.url === API).flush({ rows: [FIELD], total: 1 });
  });

  it('changes a field without letting its code be changed', async () => {
    const { http, fixture, el, press, type } = await setup();
    el.querySelector<HTMLButtonElement>('button[aria-label="Edit GIS001"]')!.click();
    fixture.detectChanges();
    expect(el.querySelector<HTMLInputElement>('#field-code')!.disabled).toBe(true);
    type('business-name', 'Node type 2');
    press('Update', 'dialog');
    const request = http.expectOne({ method: 'PATCH', url: `${API}/GIS001` });
    expect(request.request.body).toEqual({
      businessName: 'Node type 2',
      technicalName: 'node_type',
      domainCode: '',
    });
    request.flush(null);
  });

  it('asks before deleting, and shows the reason when the API refuses', async () => {
    const { http, fixture, el, press, settle } = await setup();
    el.querySelector<HTMLButtonElement>('button[aria-label="Delete GIS001"]')!.click();
    fixture.detectChanges();
    http.expectNone({ method: 'DELETE', url: `${API}/GIS001` });
    press('Delete', 'dialog');
    http
      .expectOne({ method: 'DELETE', url: `${API}/GIS001` })
      .flush(
        { message: 'This field has code values. Delete them first' },
        { status: 409, statusText: 'Conflict' },
      );
    await settle();
    expect(el.textContent).toContain('This field has code values. Delete them first');
  });
});
