import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../../core/services/auth.service';
import type { Assignment, AssignmentOptions } from '../services/roles.service';
import { RoleAssignments } from './role-assignments';

const API = '/api/v1/role-assignments';
const row = (values: Partial<Assignment>): Assignment => ({
  id: 1,
  userId: 4,
  userName: 'Meena Devi',
  username: 'meena.devi',
  roleCode: 'BLOCK_OFFICER',
  roleName: 'Block Officer',
  places: 'Bakshi Ka Talab',
  from: '2026-04-01T00:00:00Z',
  until: null,
  givenBy: 'Security Administrator',
  status: 'ACTIVE',
  reason: 'Posting',
  note: null,
  ...values,
});
const ACTIVE = [
  row({ id: 1 }),
  row({
    id: 3,
    userId: 6,
    userName: 'Ravi Kumar',
    username: 'ravi.kumar',
    places: null,
    until: '2099-01-01T00:00:00Z',
  }),
];
const REVOKED = [
  row({
    id: 2,
    userId: 7,
    userName: 'Sanjay Verma',
    username: 'sanjay.verma',
    status: 'REVOKED',
    until: '2026-07-02T10:00:00Z',
    note: 'Transferred',
  }),
  row({
    id: 5,
    userId: 8,
    userName: 'Asha Auditor',
    username: 'asha.auditor',
    status: 'REVOKED',
    until: '2026-08-01T00:00:00Z',
  }),
];
const OPTIONS: AssignmentOptions = {
  users: [{ id: 4, name: 'Meena Devi', username: 'meena.devi' }],
  roles: [
    {
      id: 12,
      code: 'SURVEYOR',
      name: 'Surveyor',
      permissions: ['gis_file.VIEW', 'gis_file.EXPORT'],
    },
  ],
  resourceNames: { gis_file: 'GIS files' },
  actionNames: { VIEW: 'View', EXPORT: 'Export' },
};
const ALL = ['role_assignment.VIEW', 'role_assignment.CREATE', 'role_assignment.UPDATE'];

describe('Role assignment page', () => {
  /** A page of the list: the rows, and the users in all. */
  const page = (rows: Assignment[], total = new Set(rows.map((r) => r.userId)).size) => ({
    rows,
    total,
  });

  async function setup(permissions = ALL, active = ACTIVE, total?: number) {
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
    const fixture = TestBed.createComponent(RoleAssignments);
    fixture.detectChanges();
    const list = http.expectOne((r) => r.url === API && r.method === 'GET');
    expect(list.request.params.get('status')).toBe('ACTIVE');
    expect([list.request.params.get('limit'), list.request.params.get('offset')]).toEqual([
      '25',
      '0',
    ]);
    list.flush(page(active, total));
    http.expectOne(`${API}/options`).flush(OPTIONS);
    // A turn of the event loop lets both answers arrive before the page is checked.
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve));
      await fixture.whenStable();
      fixture.detectChanges();
    };
    await settle();
    const el = fixture.nativeElement as HTMLElement;
    const press = (text: string, scope = '') =>
      [...el.querySelectorAll<HTMLButtonElement>(`${scope} button`)]
        .find((button) => button.textContent?.trim() === text)!
        .click();
    const set = (id: string, value: string, event = 'input') => {
      const input = el.querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`)!;
      input.value = value;
      input.dispatchEvent(new Event(event));
      fixture.detectChanges();
    };
    const label = (text: string) =>
      el.querySelector<HTMLButtonElement>(`button[aria-label="${text}"]`);
    /** Answers the fresh read of one user's roles in force that a Revoke button makes. */
    const userRoles = async (userId: number, rows: Assignment[]) => {
      const read = http.expectOne(
        (r) => r.url === API && r.params.get('userId') === String(userId),
      );
      expect(read.request.params.get('status')).toBe('ACTIVE');
      read.flush(page(rows));
      await settle();
    };
    /** Types into the search box and waits for the pause that sends it. */
    const search = async (term: string) => {
      set('assignment-search', term);
      await new Promise((resolve) => setTimeout(resolve, 300));
    };
    return { http, fixture, el, press, set, label, settle, userRoles, search };
  }

  it('lists the active assignments first, with where each user works', async () => {
    const { el } = await setup();
    const rows = [...el.querySelectorAll('tbody tr')].map((tr) =>
      tr.textContent!.replace(/\s+/g, ' '),
    );
    expect(rows.length).toBe(2);
    expect(rows[0]).not.toContain('Default');
    expect(rows[0]).toContain('Bakshi Ka Talab');
    expect(rows[0]).toContain('No end date');
    expect(rows[0]).toContain('Security Administrator');
    expect(rows[0]).toContain('Active');
    expect(rows[1]).toContain('Not placed yet');
    expect(el.querySelector<HTMLSelectElement>('#assignment-status')!.value).toBe('ACTIVE');
    const options = [...el.querySelectorAll<HTMLOptionElement>('#assignment-status option')];
    expect(options.map((o) => o.textContent?.trim())).toEqual(['Active', 'Revoked']);
  });

  it('pages users on the server, and searches there once typing pauses', async () => {
    const { http, el, press, settle, search } = await setup(ALL, ACTIVE, 60);
    expect(el.textContent).not.toContain('Showing the newest');
    expect(el.textContent).toContain('of 60');
    press('Next');
    const next = http.expectOne((r) => r.url === API && r.params.get('offset') === '25');
    next.flush(page([row({ id: 9, userId: 9, userName: 'Page Two' })], 60));
    await settle();
    expect(el.textContent).toContain('Page Two');
    await search('ravi');
    const searched = http.expectOne((r) => r.url === API && r.params.get('q') === 'ravi');
    expect(searched.request.params.get('offset')).toBe('0');
    searched.flush(page([ACTIVE[1]!]));
    await settle();
    expect(el.querySelectorAll('tbody tr').length).toBe(1);
  });

  it('shows a user with several roles on one line, the roles separated by commas', async () => {
    const { http, fixture, el, label, press, set, userRoles } = await setup(ALL, [
      row({
        id: 1,
        userId: 10,
        userName: 'Arun',
        username: 'arun',
        roleName: 'Super administrator',
        from: '2026-11-17T10:00:00Z',
        givenBy: 'Shani Gupta',
      }),
      row({
        id: 7,
        userId: 11,
        userName: 'Shani Gupta',
        username: 'shani',
        roleName: 'Super administrator',
        givenBy: 'Shani Gupta',
      }),
      row({
        id: 2,
        userId: 10,
        userName: 'Arun',
        username: 'arun',
        roleName: 'Admin',
        from: '2026-11-18T10:00:00Z',
        until: '2099-01-01T00:00:00Z',
        givenBy: 'Meena Devi',
      }),
    ]);
    const lines = [...el.querySelectorAll('tbody tr')].map((tr) =>
      [...tr.querySelectorAll('td')].map((td) => td.textContent!.replace(/\s+/g, ' ').trim()),
    );
    expect(lines).toHaveLength(2);
    expect(lines[0]!.slice(0, 6)).toEqual([
      'Arunarun',
      'Super administrator, Admin',
      'Bakshi Ka Talab',
      '17/11/2026',
      'No end date',
      'Shani Gupta, Meena Devi',
    ]);
    expect(lines[1]![1]).toBe('Super administrator');
    // One Revoke button per user; for several roles it opens a list with a Revoke button for each role.
    const buttons = (row: number) =>
      [...el.querySelectorAll(`tbody tr:nth-child(${row}) button`)].map((b) =>
        b.textContent?.trim(),
      );
    expect(buttons(1)).toEqual(['Revoke']);
    expect(buttons(2)).toEqual(['Revoke']);
    const roles = el.querySelector('dialog[aria-labelledby="assignment-roles-title"]')!;
    label('Revoke a role of Arun')!.click();
    // The popup lists the user's roles read afresh, not the ones the page holds.
    await userRoles(10, [
      row({
        id: 1,
        userId: 10,
        userName: 'Arun',
        username: 'arun',
        roleName: 'Super administrator',
      }),
      row({
        id: 2,
        userId: 10,
        userName: 'Arun',
        username: 'arun',
        roleName: 'Admin',
        until: '2099-01-01T00:00:00Z',
      }),
    ]);
    expect(roles.hasAttribute('open')).toBe(true);
    const listed = [...roles.querySelectorAll('li')].map((li) =>
      li.textContent!.replace(/\s+/g, ' ').trim(),
    );
    expect(listed).toEqual([
      'Super administrator BLOCK_OFFICER · No end date Revoke',
      'Admin BLOCK_OFFICER · 01/01/2099 Revoke',
    ]);
    label('Revoke Admin for Arun')!.click();
    fixture.detectChanges();
    expect(roles.hasAttribute('open')).toBe(false);
    set('revoke-reason', 'Not needed now');
    press('Revoke', 'dialog[open]');
    http.expectOne({ method: 'POST', url: `${API}/2/revoke` }).flush(null);
  });

  it("lists the user's roles in force afresh when the page has only one of them, and reloads when none is left", async () => {
    const { http, label, el, userRoles, settle } = await setup();
    label('Revoke Block Officer for Meena Devi')!.click();
    await userRoles(4, [row({ id: 1 }), row({ id: 12, roleName: 'Surveyor' })]);
    const roles = el.querySelector('dialog[aria-labelledby="assignment-roles-title"]')!;
    expect(roles.hasAttribute('open')).toBe(true);
    expect(roles.querySelectorAll('li')).toHaveLength(2);
    roles
      .querySelector<HTMLButtonElement>('button[aria-label="Revoke Surveyor for Meena Devi"]')!
      .click();
    label('Revoke Block Officer for Ravi Kumar')!.click();
    await userRoles(6, []);
    http.expectOne((r) => r.url === API && !r.params.has('userId')).flush(page([ACTIVE[0]!]));
    await settle();
    expect(el.querySelectorAll('tbody tr').length).toBe(1);
  });

  it('shows the revoked assignments when the filter asks for them, then the active ones again', async () => {
    const { http, el, set, settle } = await setup();
    set('assignment-status', 'REVOKED', 'change');
    const revoked = http.expectOne((r) => r.url === API && r.params.get('status') === 'REVOKED');
    revoked.flush(page(REVOKED));
    await settle();
    const rows = [...el.querySelectorAll('tbody tr')].map((tr) =>
      tr.textContent!.replace(/\s+/g, ' '),
    );
    expect(rows.length).toBe(2);
    expect(rows[0]).toContain('Revoked');
    expect(rows[0]).toContain('Reason: Transferred');
    expect(rows[1]).toContain('Ended on its last day');
    expect(el.querySelector('button[aria-label^="Revoke "]')).toBeNull();
    set('assignment-status', 'ACTIVE', 'change');
    http.expectOne((r) => r.url === API && r.params.get('status') === 'ACTIVE').flush(page(ACTIVE));
    await settle();
    expect(el.querySelectorAll('tbody tr').length).toBe(2);
  });

  it('offers to revoke an active assignment', async () => {
    const { label } = await setup();
    expect(label('Revoke Block Officer for Meena Devi')).not.toBeNull();
    expect(label('Revoke Block Officer for Ravi Kumar')).not.toBeNull();
  });

  it('offers only what the role may do', async () => {
    const view = await setup(['role_assignment.VIEW']);
    expect(view.el.textContent).not.toContain('Assign role');
    expect(view.label('Revoke Block Officer for Meena Devi')).toBeNull();
    TestBed.resetTestingModule();
    const create = await setup(['role_assignment.VIEW', 'role_assignment.CREATE']);
    expect(create.el.textContent).toContain('Assign role');
    expect(create.label('Revoke Block Officer for Meena Devi')).toBeNull();
  });

  it('does not send an incomplete form, and says what is missing', async () => {
    const { http, fixture, el, press } = await setup();
    press('Assign role');
    fixture.detectChanges();
    press('Assign role', 'dialog');
    fixture.detectChanges();
    http.expectNone({ method: 'POST', url: API });
    const text = el.querySelector('dialog')!.textContent;
    expect(text).toContain('Select a user.');
    expect(text).toContain('Select a role.');
    expect(text).toContain('Enter the reason.');
    expect(el.querySelector('#assignment-node')).toBeNull();
    expect(el.querySelector('#assignment-scope')).toBeNull();
  });

  it('shows what the chosen role allows and gives the role at once', async () => {
    const { http, fixture, el, press, set } = await setup();
    press('Assign role');
    fixture.detectChanges();
    set('assignment-user', '4', 'change');
    set('assignment-role', '12', 'change');
    set('assignment-until', '2099-03-31');
    set('assignment-reason', 'New engineer');
    const dialog = el.querySelector('dialog')!.textContent!.replace(/\s+/g, ' ');
    expect(dialog).toMatch(/What this role allows\s*GIS files\s*View\s*Export/);
    press('Assign role', 'dialog');
    const assigned = http.expectOne({ method: 'POST', url: API });
    expect(assigned.request.body).toEqual({
      userId: 4,
      roleId: 12,
      until: new Date('2099-03-31T23:59:59').toISOString(),
      reason: 'New engineer',
    });
    assigned.flush({ id: 9 });
  });

  it('needs a reason to revoke', async () => {
    const { http, fixture, el, press, set, label, userRoles } = await setup();
    label('Revoke Block Officer for Meena Devi')!.click();
    await userRoles(4, [row({ id: 1 })]);
    fixture.detectChanges();
    press('Revoke', 'dialog');
    fixture.detectChanges();
    http.expectNone(`${API}/1/revoke`);
    expect(
      el.querySelector('dialog[aria-labelledby="assignment-revoke-title"]')!.textContent,
    ).toContain('Enter the reason.');
    set('revoke-reason', 'Transferred');
    press('Revoke', 'dialog');
    const revoke = http.expectOne({ method: 'POST', url: `${API}/1/revoke` });
    expect(revoke.request.body).toEqual({ reason: 'Transferred' });
    revoke.flush(null);
  });

  it('shows the reason when the API refuses', async () => {
    const { http, el, press, set, label, settle, userRoles } = await setup();
    label('Revoke Block Officer for Meena Devi')!.click();
    await userRoles(4, [row({ id: 1 })]);
    set('revoke-reason', 'Transferred');
    press('Revoke', 'dialog');
    http
      .expectOne({ method: 'POST', url: `${API}/1/revoke` })
      .flush({ message: 'Assignment not found' }, { status: 404, statusText: 'Not Found' });
    await settle();
    expect(el.textContent).toContain('Assignment not found');
  });
});
