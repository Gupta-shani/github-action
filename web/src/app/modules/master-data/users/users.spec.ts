import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../../core/services/auth.service';
import { Users } from './users';
import type { UserRow } from '../services/users.service';

const ROW: UserRow = {
  id: 7,
  username: 'ravi.kumar',
  employeeCode: 'UP-0006',
  createdAt: '2026-01-01T00:00:00Z',
  fullName: 'Ravi Kumar',
  mobile: '9876543210',
  email: null,
  designation: 'Officer',
  status: 'ACTIVE',
  roles: 'District Magistrate',
  lastLoginAt: null,
};

describe('Users page', () => {
  async function setup(permissions: string[], rows: UserRow[] = [ROW], total = rows.length) {
    HTMLDialogElement.prototype.showModal ??= function () {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close ??= function () {
      this.removeAttribute('open');
    };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { can: (p: string) => permissions.includes(p) } },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(Users);
    fixture.detectChanges();
    http.expectOne((r) => r.url === '/api/v1/users').flush({ rows, total });
    await fixture.whenStable();
    fixture.detectChanges();
    return { http, fixture, el: fixture.nativeElement as HTMLElement };
  }

  const click = (el: HTMLElement, label: string) =>
    el.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click();

  it('lists users with their role and shows "Never" for a user who has not logged in', async () => {
    const { el } = await setup(['user_admin.VIEW']);
    expect(el.querySelector('tbody')!.textContent).toContain('District Magistrate');
    expect(el.querySelector('tbody')!.textContent).toContain('Never');
  });

  it('searches on the server and shows the answer to the latest search when an earlier one answers late', async () => {
    const { http, fixture, el } = await setup(['user_admin.VIEW']);
    const search = (term: string) => {
      const input = el.querySelector<HTMLInputElement>('#search')!;
      input.value = term;
      input.dispatchEvent(new Event('input'));
      return new Promise((resolve) => setTimeout(resolve, 300));
    };
    await search('ra');
    await search('ravi');
    const [early, late] = http.match((r) => r.url === '/api/v1/users');
    expect(early!.request.params.get('q')).toBe('ra');
    expect(late!.request.params.get('q')).toBe('ravi');
    expect(late!.request.params.get('offset')).toBe('0');
    late!.flush({ rows: [{ ...ROW, fullName: 'Ravi Late' }], total: 1 });
    await fixture.whenStable();
    early!.flush({ rows: [ROW, { ...ROW, id: 8 }], total: 2 });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelectorAll('tbody tr').length).toBe(1);
    expect(el.querySelector('tbody')!.textContent).toContain('Ravi Late');
  });

  it('asks the server for the next page of 25', async () => {
    const { http, fixture, el } = await setup(
      ['user_admin.VIEW'],
      Array.from({ length: 25 }, (_, i) => ({ ...ROW, id: i + 1 })),
      60,
    );
    expect(el.textContent).toContain('1–25 of 60');
    [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Next')!.click();
    const next = http.expectOne((r) => r.url === '/api/v1/users');
    expect([next.request.params.get('limit'), next.request.params.get('offset')]).toEqual([
      '25',
      '25',
    ]);
    next.flush({ rows: [ROW], total: 60 });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.textContent).toContain('26–50 of 60');
  });

  it('names every status of a user in words, not as a code', async () => {
    const statuses = ['ACTIVE', 'DISABLED', 'PENDING', 'LOCKED', 'SUSPENDED'] as const;
    const { el } = await setup(
      ['user_admin.VIEW'],
      statuses.map((status, i) => ({ ...ROW, id: i + 1, status })),
    );
    const shown = [...el.querySelectorAll('tbody td:nth-child(6)')].map((td) =>
      td.textContent?.trim(),
    );
    expect(shown).toEqual(['Active', 'Deactivated', 'Pending', 'Locked', 'Suspended']);
  });

  it('offers no actions to a role that may only view', async () => {
    const { el } = await setup(['user_admin.VIEW']);
    expect(el.textContent).not.toContain('Create user');
    expect(el.querySelector('button[aria-label="Edit Ravi Kumar"]')).toBeNull();
  });

  it('does not send a create request until the form is valid', async () => {
    const { http, fixture, el } = await setup(['user_admin.VIEW', 'user_admin.CREATE']);
    [...el.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Create user')!
      .click();
    fixture.detectChanges();
    el.querySelector('form')!.dispatchEvent(new Event('submit'));
    fixture.detectChanges();
    http.expectNone('/api/v1/users');
    expect(el.textContent).toContain('Enter the full name.');
  });

  it('creates a user, then reloads the list', async () => {
    const { http, fixture, el } = await setup(['user_admin.VIEW', 'user_admin.CREATE']);
    [...el.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Create user')!
      .click();
    fixture.detectChanges();
    const type = (id: string, value: string) => {
      const input = el.querySelector<HTMLInputElement>(`#${id}`)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    type('fullName', 'New Person');
    type('username', 'new.person');
    type('mobile', '9876543211');
    type('designation', 'Surveyor');
    type('password', 'Temp-Pass#2026x');
    el.querySelector('form')!.dispatchEvent(new Event('submit'));
    const create = http.expectOne('/api/v1/users');
    expect(create.request.body).toEqual({
      fullName: 'New Person',
      mobile: '9876543211',
      designation: 'Surveyor',
      username: 'new.person',
      password: 'Temp-Pass#2026x',
    });
    create.flush({ id: 8 }, { status: 201, statusText: 'Created' });
    await fixture.whenStable();
    http.expectOne((r) => r.url === '/api/v1/users').flush({ rows: [ROW], total: 1 });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('.notice-ok')?.textContent?.trim()).toBe('User New Person created.');
  });

  it('deactivates only after the confirmation', async () => {
    const { http, fixture, el } = await setup(['user_admin.VIEW', 'user_admin.UPDATE']);
    click(el, 'Deactivate Ravi Kumar');
    fixture.detectChanges();
    http.expectNone('/api/v1/users/7/deactivate');
    el.querySelector<HTMLButtonElement>('dialog button[type="submit"]')!.click();
    http
      .expectOne('/api/v1/users/7/deactivate')
      .flush(null, { status: 204, statusText: 'No Content' });
    await fixture.whenStable();
    http
      .expectOne((r) => r.url === '/api/v1/users')
      .flush({ rows: [{ ...ROW, status: 'DISABLED' }], total: 1 });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('.notice-ok')?.textContent?.trim()).toBe(
      'Ravi Kumar is deactivated and signed out everywhere.',
    );
  });

  it('shows the API refusal in the dialog', async () => {
    const { http, fixture, el } = await setup(['user_admin.VIEW', 'user_admin.UPDATE']);
    click(el, 'Deactivate Ravi Kumar');
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('dialog button[type="submit"]')!.click();
    http
      .expectOne('/api/v1/users/7/deactivate')
      .flush(
        { message: 'You cannot deactivate your own account' },
        { status: 400, statusText: 'Bad Request' },
      );
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('dialog [role="alert"]')!.textContent).toContain('your own account');
  });

  it('marks the five required fields, takes only ten digits for the mobile, and shows one short password message', async () => {
    const { http, fixture, el } = await setup(['user_admin.VIEW', 'user_admin.CREATE']);
    [...el.querySelectorAll('button')]
      .find((b) => b.textContent?.trim() === 'Create user')!
      .click();
    fixture.detectChanges();
    const form = el.querySelector('form')!;
    for (const id of ['fullName', 'username', 'mobile', 'designation', 'password']) {
      expect(form.querySelector(`label[for="${id}"] .text-danger`)?.textContent).toBe('*');
      expect(form.querySelector(`#${id}`)!.getAttribute('aria-required')).toBe('true');
    }
    expect(form.querySelectorAll('label .text-danger').length).toBe(5);
    const type = (id: string, value: string) => {
      const input = el.querySelector<HTMLInputElement>(`#${id}`)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      return input;
    };
    expect(type('mobile', '98a76-543 21012').value).toBe('9876543210');
    expect(type('mobile', '12345').value).toBe('12345');
    type('password', 'short');
    form.dispatchEvent(new Event('submit'));
    fixture.detectChanges();
    http.expectNone('/api/v1/users');
    expect(el.textContent).toContain('Enter a 10-digit mobile number.');
    expect(el.textContent).toContain('Enter the designation.');
    expect(el.textContent).toContain('Minimum 12 characters.');
    expect(el.textContent).not.toContain('character mix');
  });
});
