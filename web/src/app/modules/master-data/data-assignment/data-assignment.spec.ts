import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { AuthService } from '../../../core/services/auth.service';
import type { DataAssignment } from '../services/data-assignment.service';
import type { NodeEntry } from '../services/hierarchy.service';
import { DataAssignmentPage } from './data-assignment';

const node = (cd: number, name: string, parent: NodeEntry | null): NodeEntry => ({
  cd,
  name,
  userCd: name.toUpperCase(),
  nodeType: null,
  level: (parent?.level ?? 0) + 1,
  parentCd: parent?.cd ?? null,
  path: [...(parent?.path ?? []), name],
});
const ROOT = node(1, 'Prayagraj', null);
const ZONE_1 = node(2, 'Pda Zone 1', ROOT);
const ZONE_2 = node(3, 'Pda Zone 2', ROOT);
const PROJECT_1 = node(4, 'Project 1 (Z1)', ZONE_1);
const PROJECT_2 = node(5, 'Project 2 (Z1)', ZONE_1);
const OPTIONS = {
  users: [
    { id: 7, name: 'Asha Rao', username: 'asha' },
    { id: 8, name: 'Ravi Singh', username: 'ravi' },
  ],
  nodes: [ROOT, ZONE_1, PROJECT_1, PROJECT_2, ZONE_2],
  levelNames: ['Authority', 'Zone', 'Project'],
};
const assignment = (
  id: number,
  userName: string,
  place: NodeEntry,
  roles: string[],
): DataAssignment => ({
  id,
  userId: id,
  userName,
  username: userName.split(' ')[0]!.toLowerCase(),
  nodeCd: place.cd,
  level: place.level,
  path: place.path,
  roles,
});
const LIST = [
  assignment(1, 'Asha Rao', ZONE_1, ['Surveyor']),
  assignment(2, 'Ravi Singh', PROJECT_1, ['Supervisor', 'Surveyor']),
  assignment(3, 'Asha Rao', ZONE_2, ['Surveyor']),
  assignment(4, 'Shani Gupta', ROOT, []),
  // A row whose node is no longer in the tree: the API gives no path.
  { ...assignment(5, 'Shani Gupta', ROOT, []), nodeCd: 10, path: [] },
];
const API = '/api/v1/data-assignments';
const EVERYTHING = ['data_assignment.VIEW', 'data_assignment.CREATE', 'data_assignment.DELETE'];

describe('Access management page', () => {
  async function setup(permissions = EVERYTHING, total = LIST.length) {
    HTMLDialogElement.prototype.showModal ??= function () {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close ??= function () {
      this.removeAttribute('open');
    };
    Element.prototype.scrollIntoView ??= () => undefined;
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { can: (p: string) => permissions.includes(p) } },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(DataAssignmentPage);
    // An answer is handled over a few turns of the event loop; one turn lets it finish before the page is checked.
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve));
      await fixture.whenStable();
      fixture.detectChanges();
    };
    /**
     * Answers the latest read of the list (a page) and gives its request. An earlier read still open (the picker can ask
     * twice as a level opens) is answered first with nothing, which the page drops as out of date.
     */
    const answer = async (rows: DataAssignment[] = LIST, total = rows.length) => {
      await settle();
      const reads = http.match((r) => r.method === 'GET' && r.url === API);
      expect(reads.length).toBeGreaterThan(0);
      const latest = reads.pop()!;
      latest.flush({ rows, total });
      reads.forEach((read) => read.flush({ rows: [], total: 0 }));
      await settle();
      return latest.request;
    };
    fixture.detectChanges();
    const first = await answer(LIST, total);
    expect([first.params.get('q'), first.params.get('limit'), first.params.get('offset')]).toEqual([
      '',
      '25',
      '0',
    ]);
    expect(first.params.has('node')).toBe(false);
    http.expectOne({ method: 'GET', url: `${API}/options` }).flush(OPTIONS);
    await settle();
    const el = fixture.nativeElement as HTMLElement;
    const press = (text: string) => {
      [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!.click();
      fixture.detectChanges();
    };
    const set = (id: string, value: string) => {
      const input = el.querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`)!;
      input.value = value;
      input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input'));
      fixture.detectChanges();
    };
    /** Opens the next level of the picker whose selects have ids starting with `prefix`. */
    const nextLevel = (prefix: string) => {
      const select = [
        ...el.querySelectorAll<HTMLSelectElement>(`select[id^="${prefix}-level-"]`),
      ].at(-1)!;
      select
        .parentElement!.querySelector<HTMLButtonElement>('button[aria-label="Next level"]')!
        .click();
      fixture.detectChanges();
    };
    /** User, roles and location of each row. */
    const rows = () =>
      [...el.querySelectorAll('tbody tr')]
        .filter((tr) => tr.querySelectorAll('td').length > 1)
        .map((tr) => {
          const cells = [...tr.querySelectorAll('td')];
          return [1, 2, 3].map((n) => cells[n]!.textContent!.replace(/\s+/g, ' ').trim());
        });
    return { http, fixture, el, press, set, nextLevel, rows, settle, answer };
  }

  it('lists one row for each assignment in force, as the database holds it', async () => {
    const { el, rows } = await setup();
    const heads = [...el.querySelectorAll('thead th')].map((th) => th.textContent!.trim());
    expect(heads).toEqual(['S.No.', 'User', 'Assigned role', 'Location', 'Actions']);
    expect(rows()).toEqual([
      ['Asha Rao', 'Surveyor', 'Prayagraj › Pda Zone 1'],
      ['Ravi Singh', 'Supervisor, Surveyor', 'Prayagraj › Pda Zone 1 › Project 1 (Z1)'],
      ['Asha Rao', 'Surveyor', 'Prayagraj › Pda Zone 2'],
      ['Shani Gupta', 'No role yet', 'Prayagraj'],
      ['Shani Gupta', 'No role yet', 'Node 10, no longer in the hierarchy'],
    ]);
    expect(el.querySelector('tbody')!.textContent).not.toContain('asha');
    expect([...el.querySelectorAll('tbody button')].map((b) => b.textContent!.trim())).toEqual(
      Array(5).fill('Make inactive'),
    );
    expect(el.textContent).toContain('Showing 5 assignments');
  });

  it('asks the server for the node chosen (and what is below it) a level at a time, and for the words typed', async () => {
    const { el, set, nextLevel, rows, answer } = await setup();
    expect(
      [...el.querySelectorAll('#filter-level-1 option')].map((o) => o.textContent!.trim()),
    ).toEqual(['All', 'Prayagraj']);
    expect(el.querySelector('section[aria-label="Filters"]')!.textContent).toContain('Authority');
    set('filter-level-1', '1');
    expect((await answer(LIST.slice(0, 4))).params.get('node')).toBe('1');
    expect(rows().length).toBe(4);
    nextLevel('filter');
    set('filter-level-2', '3');
    const zone = await answer([LIST[2]!]);
    expect([zone.params.get('node'), zone.params.get('offset')]).toEqual(['3', '0']);
    expect(rows()).toEqual([['Asha Rao', 'Surveyor', 'Prayagraj › Pda Zone 2']]);
    set('search', 'nobody');
    await new Promise((resolve) => setTimeout(resolve, 300));
    const searched = await answer([]);
    expect([searched.params.get('q'), searched.params.get('node')]).toEqual(['nobody', '3']);
    expect(el.querySelector('tbody')!.textContent).toContain('No assignments match.');
    expect(el.textContent).toContain('Showing 0 assignments');
  });

  it('asks the server for the next page of 25, numbering rows on from the first page', async () => {
    const { el, press, answer } = await setup(EVERYTHING, 40);
    expect(el.textContent).toContain('1–25 of 40');
    expect(el.textContent).toContain('Showing 40 assignments');
    press('Next');
    expect((await answer([LIST[1]!], 40)).params.get('offset')).toBe('25');
    expect(el.querySelector('tbody td')!.textContent!.trim()).toBe('26');
    expect(el.textContent).toContain('26–40 of 40');
  });

  it('calls the third level Scheme, not the database name Project', async () => {
    const { el, set, nextLevel } = await setup();
    set('filter-level-1', '1');
    nextLevel('filter');
    set('filter-level-2', '2');
    nextLevel('filter');
    const labels = [...el.querySelectorAll('section[aria-label="Filters"] .bg-tint')].map((l) =>
      l.textContent!.trim(),
    );
    expect(labels).toEqual(['Authority', 'Zone', 'Scheme']);
  });

  it('offers no changes to a role that may only view', async () => {
    const { el } = await setup(['data_assignment.VIEW']);
    expect(el.textContent).not.toContain('+ Assign User');
    expect(el.querySelector('tbody button')).toBeNull();
  });

  it('assigns the node chosen a level at a time', async () => {
    const { http, el, press, set, nextLevel, answer } = await setup();
    press('+ Assign User');
    set('assign-level-1', '1');
    nextLevel('assign');
    set('assign-level-2', '2');
    nextLevel('assign');
    set('assign-level-3', '5');
    expect(el.textContent).toContain('Prayagraj › Pda Zone 1 › Project 2 (Z1)');
    const form = el.querySelector('form')!.textContent!.replace(/\s+/g, ' ');
    expect(form).toContain('Authority');
    expect(form).toContain('Zone');
    expect(form).toContain('Project');
    expect([...el.querySelectorAll('#userId option')].map((o) => o.textContent!.trim())).toEqual([
      'Select User',
      'Asha Rao',
      'Ravi Singh',
    ]);
    set('userId', '8');
    el.querySelector('form')!.dispatchEvent(new Event('submit'));
    const create = http.expectOne({ method: 'POST', url: API });
    expect(create.request.body).toEqual({ userId: 8, nodeCd: 5 });
    create.flush({ id: 9 });
    await answer();
    expect(el.querySelector('h1')!.textContent).toContain('Access management');
    expect(el.querySelector('#userId')).toBeNull();
  });

  it('comes back from the form with the list not narrowed, as the picker shows', async () => {
    const { el, press, set, rows, answer } = await setup();
    set('filter-level-1', '1');
    await answer(LIST.slice(0, 4));
    press('+ Assign User');
    press('Go To List');
    expect((await answer()).params.has('node')).toBe(false);
    expect(el.querySelector<HTMLSelectElement>('#filter-level-1')!.value).toBe('');
    expect(rows().length).toBe(5);
  });

  it('assigns the authority itself when only level 1 is chosen', async () => {
    const { http, el, press, set } = await setup();
    press('+ Assign User');
    set('assign-level-1', '1');
    set('userId', '7');
    el.querySelector('form')!.dispatchEvent(new Event('submit'));
    expect(http.expectOne({ method: 'POST', url: API }).request.body).toEqual({
      userId: 7,
      nodeCd: 1,
    });
  });

  it('does not send an incomplete form and marks what is missing', async () => {
    const { http, el, press, fixture } = await setup();
    press('+ Assign User');
    el.querySelector('form')!.dispatchEvent(new Event('submit'));
    fixture.detectChanges();
    http.expectNone({ method: 'POST', url: API });
    expect(el.querySelectorAll('.is-invalid').length).toBe(2);
    expect(el.textContent).toContain('Select a node.');
    expect(el.textContent).toContain('Select a user.');
  });

  it('shows the API refusal inside the form', async () => {
    const { http, el, press, set, settle } = await setup();
    press('+ Assign User');
    set('assign-level-1', '1');
    set('userId', '7');
    el.querySelector('form')!.dispatchEvent(new Event('submit'));
    http
      .expectOne({ method: 'POST', url: API })
      .flush(
        { message: 'This user is already assigned here' },
        { status: 409, statusText: 'Conflict' },
      );
    await settle();
    expect(el.querySelector('form [role="alert"]')!.textContent).toContain('already assigned');
  });

  it('ends a whole placement only after the confirmation, then reads the list again', async () => {
    const { http, el, fixture, settle, rows, answer } = await setup();
    el.querySelector<HTMLButtonElement>(
      'button[aria-label="Make Asha Rao inactive in Prayagraj › Pda Zone 1"]',
    )!.click();
    fixture.detectChanges();
    const dialog = el.querySelector('dialog[open]')!.textContent!.replace(/\s+/g, ' ');
    expect(dialog).toContain('Prayagraj › Pda Zone 1');
    expect(dialog).toContain('This ends every Scheme below it for this user.');
    http.expectNone(`${API}/1/end`);
    el.querySelector('dialog[open] form')!.dispatchEvent(new Event('submit'));
    http.expectOne({ method: 'POST', url: `${API}/1/end` }).flush(null);
    await answer(LIST.filter((a) => a.id !== 1));
    http.expectNone(`${API}/options`);
    expect(rows().length).toBe(4);
  });

  it('downloads the whole list as CSV with the node and the words of the screen', async () => {
    const { http, el, press, set, settle, answer } = await setup();
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    set('filter-level-1', '1');
    await answer(LIST.slice(0, 4));
    set('search', 'asha');
    await new Promise((resolve) => setTimeout(resolve, 300));
    await answer([LIST[0]!]);
    press('Download CSV');
    const button = [...el.querySelectorAll('button')].find((b) =>
      b.textContent!.includes('Downloading...'),
    )!;
    expect(button.disabled).toBe(true);
    const request = http.expectOne((r) => r.url === `${API}/export.csv`);
    expect([
      request.request.params.get('node'),
      request.request.params.get('q'),
      request.request.params.has('limit'),
    ]).toEqual(['1', 'asha', false]);
    request.flush(new Blob(['S.No.']));
    await settle();
    expect(click).toHaveBeenCalled();
    expect(el.textContent).toContain('Download CSV');
    create.mockRestore();
    click.mockRestore();
  });

  it('shows why a download was refused, and offers none for an empty list', async () => {
    const { http, el, press, settle, answer } = await setup();
    press('Download CSV');
    http
      .expectOne(`${API}/export.csv`)
      .flush(
        new Blob([JSON.stringify({ message: 'More than 2,00,000 rows: narrow the filters' })], {
          type: 'application/json',
        }),
        {
          status: 400,
          statusText: 'Bad Request',
        },
      );
    await settle();
    await settle();
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('More than 2,00,000 rows');
    el.querySelector<HTMLInputElement>('#search')!.value = 'nobody';
    el.querySelector('#search')!.dispatchEvent(new Event('input'));
    await new Promise((resolve) => setTimeout(resolve, 300));
    await answer([]);
    const download = [...el.querySelectorAll('button')].find(
      (b) => b.textContent!.trim() === 'Download CSV',
    )!;
    expect(download.disabled).toBe(true);
  });
});
