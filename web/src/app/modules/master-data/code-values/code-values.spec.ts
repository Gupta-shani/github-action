import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../../core/services/auth.service';
import { CodeValues } from './code-values';

const API = '/api/v1/master-data';
const FIELD = {
  id: 1,
  code: 'GIS001',
  businessName: 'Node type',
  technicalName: 'node_type',
  domainCode: null,
};
const VALUE = { id: 5, code: 'Project', value: 'Project' };

describe('Code values page', () => {
  async function setup() {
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
        { provide: AuthService, useValue: { can: () => true } },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(CodeValues);
    fixture.detectChanges();
    http.expectOne(`${API}/fields/choices`).flush([FIELD]);
    const settle = async () => {
      await fixture.whenStable();
      fixture.detectChanges();
    };
    await settle();
    const el = fixture.nativeElement as HTMLElement;
    const button = (text: string, scope = '') =>
      [...el.querySelectorAll<HTMLButtonElement>(`${scope} button`)].find(
        (candidate) => candidate.textContent?.trim() === text,
      )!;
    const choose = async (code: string) => {
      const select = el.querySelector<HTMLSelectElement>('#field')!;
      select.value = code;
      select.dispatchEvent(new Event('change'));
      http
        .expectOne((r) => r.url === `${API}/code-values` && r.params.get('field') === code)
        .flush({ rows: [VALUE], total: 1 });
      await settle();
    };
    const type = (id: string, value: string) => {
      const input = el.querySelector<HTMLInputElement>(`#${id}`)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    return { http, fixture, el, button, choose, type, settle };
  }

  it('waits for a field to be chosen before anything can be added', async () => {
    const { el, button } = await setup();
    expect(el.textContent).toContain('Select a field to see its code values.');
    expect(button('Add code value').disabled).toBe(true);
  });

  it('lists the code values of the chosen field', async () => {
    const { el, button, choose } = await setup();
    await choose('GIS001');
    const cells = [...el.querySelectorAll('tbody td')].map((cell) => cell.textContent?.trim());
    expect(cells.slice(0, 4)).toEqual(['1', '5', 'Project', 'Project']);
    expect(button('Add code value').disabled).toBe(false);
  });

  it('creates a code value under the chosen field, then reloads the list', async () => {
    const { http, fixture, button, choose, type, settle } = await setup();
    await choose('GIS001');
    button('Add code value').click();
    fixture.detectChanges();
    type('code', 'PROJECT');
    type('value', 'Project');
    button('Create', 'dialog').click();
    const request = http.expectOne({ method: 'POST', url: `${API}/code-values` });
    expect(request.request.body).toEqual({
      fieldCode: 'GIS001',
      code: 'PROJECT',
      value: 'Project',
    });
    request.flush({ id: 6 });
    await settle();
    http
      .expectOne((r) => r.method === 'GET' && r.url === `${API}/code-values`)
      .flush({ rows: [VALUE], total: 1 });
  });

  it('changes only the value: the code is locked', async () => {
    const { http, fixture, el, button, choose, type } = await setup();
    await choose('GIS001');
    el.querySelector<HTMLButtonElement>('button[aria-label="Edit Project"]')!.click();
    fixture.detectChanges();
    expect(el.querySelector<HTMLInputElement>('#code')!.disabled).toBe(true);
    type('value', 'Project 2');
    button('Update', 'dialog').click();
    const request = http.expectOne({ method: 'PATCH', url: `${API}/code-values/5` });
    expect(request.request.body).toEqual({ value: 'Project 2' });
    request.flush(null);
  });

  it('deletes only after the question is confirmed', async () => {
    const { http, fixture, el, button, choose } = await setup();
    await choose('GIS001');
    el.querySelector<HTMLButtonElement>('button[aria-label="Delete Project"]')!.click();
    fixture.detectChanges();
    http.expectNone({ method: 'DELETE', url: `${API}/code-values/5` });
    button('Delete', 'dialog').click();
    http.expectOne({ method: 'DELETE', url: `${API}/code-values/5` }).flush(null);
  });
});
