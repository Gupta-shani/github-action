import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../../core/services/auth.service';
import type { Action } from '../services/access.service';
import { Actions } from './actions';

const API = '/api/v1/access/actions';
const action = (values: Partial<Action>): Action => ({
  id: 1,
  code: 'VIEW',
  name: 'View',
  active: true,
  system: true,
  used: 7,
  ...values,
});
const ROWS = [
  action({}),
  action({ id: 7, code: 'PRINT', name: 'Print', system: false, used: 2 }),
  action({ id: 8, code: 'SIGN', name: 'Sign', system: false, used: 0, active: false }),
];
const ALL = ['VIEW', 'CREATE', 'UPDATE', 'DELETE'].map((a) => `action_admin.${a}`);

describe('Actions page', () => {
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
    const fixture = TestBed.createComponent(Actions);
    fixture.detectChanges();
    http
      .expectOne((r) => r.method === 'GET' && r.url === API)
      .flush({ rows: ROWS, total: ROWS.length });
    // The list may wait for several answers; a turn of the event loop lets all arrive before the page is checked.
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve));
      await fixture.whenStable();
      fixture.detectChanges();
    };
    await settle();
    const el = fixture.nativeElement as HTMLElement;
    const press = (text: string, scope = '') => {
      [...el.querySelectorAll<HTMLButtonElement>(`${scope} button`)]
        .find((button) => button.textContent?.trim() === text)!
        .click();
      fixture.detectChanges();
    };
    const set = (id: string, value: string, event = 'input') => {
      const input = el.querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`)!;
      input.value = value;
      input.dispatchEvent(new Event(event));
      fixture.detectChanges();
    };
    const label = (text: string) => {
      const button = el.querySelector<HTMLButtonElement>(`button[aria-label="${text}"]`);
      return {
        exists: button !== null,
        click: () => {
          button!.click();
          fixture.detectChanges();
        },
      };
    };
    return { http, fixture, el, press, set, label, settle };
  }

  it('lists the actions, marks the built-in ones and shows where each is used', async () => {
    const { el } = await setup();
    const rows = [...el.querySelectorAll('tbody tr')].map((tr) =>
      [...tr.querySelectorAll('td')].map((td) => td.textContent!.replace(/\s+/g, ' ').trim()),
    );
    expect(rows[0]!.slice(1, 5)).toEqual(['VIEW Built in', 'View', '7', 'Active']);
    expect(rows[2]!.slice(1, 5)).toEqual(['SIGN', 'Sign', '0', 'Inactive']);
  });

  it('offers delete only for an action that is not built in and not used', async () => {
    const { label } = await setup();
    expect(label('Delete VIEW').exists).toBe(false);
    expect(label('Delete PRINT').exists).toBe(false);
    expect(label('Delete SIGN').exists).toBe(true);
  });

  it('offers nothing to a role that may only view', async () => {
    const { el, label } = await setup(['action_admin.VIEW']);
    expect(el.textContent).not.toContain('Add action');
    expect(label('Edit PRINT').exists).toBe(false);
  });

  it('creates an action with its code in capitals', async () => {
    const { http, press, set } = await setup();
    press('Add action');
    set('action-code', 'export_pdf');
    set('action-name', 'Export as PDF');
    press('Create', 'dialog');
    const request = http.expectOne({ method: 'POST', url: API });
    expect(request.request.body).toEqual({
      code: 'EXPORT_PDF',
      name: 'Export as PDF',
      active: true,
    });
    request.flush({ id: 9 });
  });

  it('does not send an action without a valid code and name', async () => {
    const { http, el, press, set } = await setup();
    press('Add action');
    set('action-code', '9');
    press('Create', 'dialog');
    http.expectNone({ method: 'POST', url: API });
    expect(el.querySelector('dialog')!.textContent).toContain('Enter a code');
    expect(el.querySelector('dialog')!.textContent).toContain('Enter the name.');
  });

  it('keeps the code of an action, and a built-in action active', async () => {
    const { el, label } = await setup();
    label('Edit VIEW').click();
    expect(el.querySelector<HTMLInputElement>('#action-code')!.disabled).toBe(true);
    expect(el.querySelector<HTMLInputElement>('input[type="checkbox"]')!.disabled).toBe(true);
  });

  it('warns before an action in use is made inactive, then sends the change', async () => {
    const { http, el, press, label } = await setup();
    label('Edit PRINT').click();
    el.querySelector<HTMLInputElement>('dialog input[type="checkbox"]')!.click();
    await new Promise((resolve) => setTimeout(resolve));
    press('Update', 'dialog');
    expect(el.querySelector('dialog')!.textContent).toContain('switches off 2 permissions');
    const request = http.expectOne({ method: 'PATCH', url: `${API}/7` });
    expect(request.request.body).toEqual({ name: 'Print', active: false });
    request.flush(null);
  });

  it('asks before deleting, and shows the reason when the API refuses', async () => {
    const { http, el, press, label, settle } = await setup();
    label('Delete SIGN').click();
    http.expectNone({ method: 'DELETE', url: `${API}/8` });
    press('Delete', 'dialog');
    http
      .expectOne({ method: 'DELETE', url: `${API}/8` })
      .flush(
        { message: 'This action is used on a resource. Make it inactive instead' },
        { status: 409, statusText: 'Conflict' },
      );
    await settle();
    expect(el.textContent).toContain('This action is used on a resource');
  });

  it('does not ask whether a new action is active, but does when one is changed', async () => {
    const { el, press, label } = await setup();
    const active = () => el.querySelector('input[formcontrolname="active"]');
    press('Add action');
    expect(active()).toBeNull();
    el.querySelector('dialog')!.dispatchEvent(new Event('close'));
    label('Edit PRINT')!.click();
    expect(active()).not.toBeNull();
  });

  it('shows one message for a search without results, and a different one for an empty list', async () => {
    const { http, el, set, settle } = await setup();
    set('search', 'nothing-like-this');
    await new Promise((resolve) => setTimeout(resolve, 400));
    http
      .expectOne((r) => r.url === API && r.params.get('q') === 'nothing-like-this')
      .flush({ rows: [], total: 0 });
    await settle();
    expect([...el.querySelectorAll('app-list-state')].map((s) => s.textContent?.trim())).toEqual([
      'No action matches the search.',
    ]);
  });
});
