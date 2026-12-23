import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../../core/services/auth.service';
import type { NodeEntry } from '../services/hierarchy.service';
import { Hierarchy } from './hierarchy';

const node = (
  cd: number,
  name: string,
  userCd: string,
  parent: NodeEntry | null,
  nodeType: string,
): NodeEntry => ({
  cd,
  name,
  userCd,
  nodeType,
  level: (parent?.level ?? 0) + 1,
  parentCd: parent?.cd ?? null,
  path: [...(parent?.path ?? []), name],
});
const PDA = node(1, 'Prayagraj', 'PDA', null, 'Authority');
const ZONE_1 = node(2, 'Pda Zone 1', 'PDA_ZONE_1', PDA, 'Zone');
const ZONE_2 = node(3, 'Pda Zone 2', 'PDA_ZONE_2', PDA, 'Zone');
const Project_1 = node(4, 'Project 1 (Z1)', 'Z1_Y1', ZONE_1, 'Project');
const Project_2 = node(5, 'Project 2 (Z1)', 'Z1Y2', ZONE_1, 'Project');
const SECTOR = node(6, 'Sector A', 'Z1_Y1_A', Project_1, 'SECTOR');
const TREE = [PDA, ZONE_1, Project_1, SECTOR, Project_2, ZONE_2];
const NODES = '/api/v1/hierarchy/nodes';
const EVERYTHING = ['hierarchy_admin.VIEW', 'hierarchy_admin.CREATE', 'hierarchy_admin.UPDATE'];

describe('Hierarchy page', () => {
  async function setup(permissions = EVERYTHING, tree = TREE) {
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
    const fixture = TestBed.createComponent(Hierarchy);
    // An answer is handled over a few turns of the event loop; one turn lets it finish before the page is checked.
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve));
      await fixture.whenStable();
      fixture.detectChanges();
    };
    /**
     * Answers every waiting read the way the API does: the authority and zones, then a page of the schemes of the zone asked
     * for whose names or code hold the words. A load reads the two one after the other, so a few rounds are answered.
     */
    const serve = async (from = tree) => {
      for (let round = 0; round < 3; round++) {
        for (const read of http.match(
          (r) => r.url === `${NODES}/top` || r.url === `${NODES}/projects`,
        )) {
          const params = read.request.params;
          if (read.request.url.endsWith('/top')) {
            read.flush(from.filter((n) => n.level <= 2));
            continue;
          }
          const zone = params.get('zoneCd');
          const words = (params.get('q') ?? '').toLowerCase();
          const found = from.filter(
            (n) =>
              n.level === 3 &&
              (!zone || n.parentCd === +zone) &&
              `${n.path.slice(1).join(' ')} ${n.userCd ?? ''}`.toLowerCase().includes(words),
          );
          const offset = +(params.get('offset') ?? 0);
          read.flush({
            rows: found.slice(offset, offset + +(params.get('limit') ?? 25)),
            total: found.length,
          });
        }
        await settle();
      }
    };
    const typed = async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      await serve();
    };
    fixture.detectChanges();
    await serve();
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
    const rows = () =>
      [...el.querySelectorAll('tbody tr')].map((tr) =>
        [...tr.querySelectorAll('td')]
          .slice(0, 3)
          .map((td) => td.textContent!.replace(/\s+/g, ' ').trim()),
      );
    const submit = () => {
      el.querySelector('form')!.dispatchEvent(new Event('submit'));
      fixture.detectChanges();
    };
    return { http, fixture, el, press, set, rows, submit, settle, serve, typed };
  }

  it('says the list is loading, and that it could not be loaded instead of "no match"', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { can: () => true } },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(Hierarchy);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('tbody')!.textContent).toContain('Loading…');
    http.expectOne(`${NODES}/top`).flush({ message: 'Down' }, { status: 500, statusText: 'Error' });
    await new Promise((resolve) => setTimeout(resolve));
    http
      .expectOne((r) => r.url === `${NODES}/projects`)
      .flush({ message: 'Down' }, { status: 500, statusText: 'Error' });
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('tbody')!.textContent).toContain('The list could not be loaded.');
    expect(el.querySelector('tbody')!.textContent).not.toContain('No nodes match.');
  });

  it('lists zones and Projects only, each with its zone, code and path', async () => {
    const { el, rows } = await setup();
    expect(rows()).toEqual([
      ['1', 'Project 1 (Z1)', 'Pda Zone 1 → Project 1 (Z1)'],
      ['2', 'Project 2 (Z1)', 'Pda Zone 1 → Project 2 (Z1)'],
    ]);
  });

  it('filters by zone and by text on the server, from the first page', async () => {
    const { http, el, set, rows, serve, typed } = await setup();
    set('zone-filter', '3');
    const zone = http.expectOne((r) => r.url === `${NODES}/projects`);
    expect([zone.request.params.get('zoneCd'), zone.request.params.get('offset')]).toEqual([
      '3',
      '0',
    ]);
    zone.flush({ rows: [], total: 0 });
    set('zone-filter', '2');
    await serve();
    expect(rows().map((row) => row[1])).toEqual(['Project 1 (Z1)', 'Project 2 (Z1)']);
    set('search', 'z1y');
    set('search', 'z1y2');
    await typed();
    expect(rows().map((row) => row[1])).toEqual(['Project 2 (Z1)']);
    set('search', 'nothing like this');
    await typed();
    expect(el.querySelector('tbody')!.textContent).toContain('No nodes match.');
  });

  it('offers no changes to a role that may only view', async () => {
    const { el } = await setup(['hierarchy_admin.VIEW']);
    expect(el.textContent).not.toContain('+ Add Zone');
    expect(el.textContent).not.toContain('+ Add Scheme');
    expect(el.querySelector('button[aria-label="Edit Project 1 (Z1)"]')).toBeNull();
    expect(el.querySelector('button[aria-label="Deactivate Project 1 (Z1)"]')).toBeNull();
    expect(el.querySelector('button[aria-label="View Project 1 (Z1)"]')).not.toBeNull();
  });

  it('cannot add a zone before the authority exists, or a Project before a zone exists', async () => {
    const { el } = await setup(EVERYTHING, []);
    expect(el.textContent).toContain('The authority is not set up yet');
    expect(el.textContent).not.toContain('+ Add Zone');
    expect(el.textContent).not.toContain('+ Add Scheme');
  });

  it('adds a zone under the authority without asking for it', async () => {
    const { http, el, press, set, submit, settle, serve } = await setup();
    press('+ Add Zone');
    expect(el.querySelector('h1')!.textContent).toContain('Zone Management');
    expect(el.querySelector('#zoneCd')).toBeNull();
    set('name', ' Pda Zone 3 ');
    expect(el.querySelector('#userCd')).toBeNull();
    submit();
    const create = http.expectOne({ method: 'POST', url: NODES });
    expect(create.request.body).toEqual({
      name: 'Pda Zone 3',
      nodeType: 'Zone',
      parentCd: 1,
    });
    create.flush({ cd: 7 });
    await settle();
    await serve();
    expect(el.querySelector('h1')!.textContent).toContain('Zone & Scheme Management');
  });

  it('adds a Project under the zone that is chosen', async () => {
    const { http, el, press, set, submit } = await setup();
    press('+ Add Scheme');
    expect(el.querySelector('h1')!.textContent).toContain('Scheme Management');
    const zones = [...el.querySelectorAll<HTMLOptionElement>('#zoneCd option')].map((o) =>
      o.textContent?.trim(),
    );
    expect(zones).toEqual(['Select Zone', 'Pda Zone 1', 'Pda Zone 2']);
    set('zoneCd', '3');
    set('name', 'Project 1 (Z2)');
    submit();
    const create = http.expectOne({ method: 'POST', url: NODES });
    expect(create.request.body).toEqual({
      name: 'Project 1 (Z2)',
      nodeType: 'Project',
      parentCd: 3,
    });
    create.flush({ cd: 8 });
  });

  it('does not send an incomplete form, marks what is missing and stays on the form', async () => {
    const { http, el, press, submit } = await setup();
    press('+ Add Scheme');
    submit();
    http.expectNone({ method: 'POST', url: NODES });
    expect(el.querySelectorAll('.is-invalid').length).toBe(2);
    expect(el.textContent).toContain('Select a zone.');
    expect(el.textContent).toContain('Enter the name.');
  });

  it('edits a Project in its zone, keeping the type it has', async () => {
    const { http, el, set, submit, fixture } = await setup();
    el.querySelector<HTMLButtonElement>('button[aria-label="Edit Project 1 (Z1)"]')!.click();
    fixture.detectChanges();
    const zone = el.querySelector<HTMLSelectElement>('#zoneCd')!;
    expect(zone.disabled).toBe(true);
    expect(zone.value).toBe('2');
    set('name', 'Project 1 renamed');
    submit();
    const update = http.expectOne({ method: 'PATCH', url: `${NODES}/4` });
    expect(update.request.body).toEqual({
      name: 'Project 1 renamed',
      nodeType: 'Project',
    });
    update.flush(null);
  });

  it('shows the API refusal inside the form and keeps what was typed', async () => {
    const { http, el, submit, settle, fixture } = await setup();
    el.querySelector<HTMLButtonElement>('button[aria-label="Edit Project 2 (Z1)"]')!.click();
    fixture.detectChanges();
    submit();
    http
      .expectOne(`${NODES}/5`)
      .flush(
        { message: 'The code Z1Y2 is already used by another node' },
        { status: 409, statusText: 'Conflict' },
      );
    await settle();
    expect(el.querySelector('form [role="alert"]')!.textContent).toContain('already used');
    expect(el.querySelector<HTMLInputElement>('#name')!.value).toBe('Project 2 (Z1)');
  });

  it('goes back to the list without saving, with the filters still shown as they apply', async () => {
    const { http, el, press, set, rows, serve, typed } = await setup();
    set('zone-filter', '2');
    await serve();
    set('search', 'Project 2');
    await typed();
    press('+ Add Zone');
    press('Go To List');
    http.expectNone({ method: 'POST', url: NODES });
    expect(rows().map((row) => row[1])).toEqual(['Project 2 (Z1)']);
    expect(el.querySelector<HTMLInputElement>('#search')!.value).toBe('Project 2');
    expect(el.querySelector<HTMLSelectElement>('#zone-filter')!.value).toBe('2');
  });

  it('shows the whole path of a node', async () => {
    const { el, fixture } = await setup();
    el.querySelector<HTMLButtonElement>('button[aria-label="View Project 2 (Z1)"]')!.click();
    fixture.detectChanges();
    const steps = [...el.querySelectorAll('dialog[open] li')].map((li) =>
      [...li.querySelectorAll('span span')].map((part) => part.textContent!.trim()),
    );
    expect(steps).toEqual([['Pda Zone 1'], ['Project 2 (Z1)']]);
  });

  it('deactivates only after the confirmation, then reads the list again', async () => {
    const { http, el, fixture, settle, serve } = await setup();
    el.querySelector<HTMLButtonElement>('button[aria-label="Deactivate Project 2 (Z1)"]')!.click();
    fixture.detectChanges();
    http.expectNone(`${NODES}/5/deactivate`);
    el.querySelector('dialog[open] form')!.dispatchEvent(new Event('submit'));
    http.expectOne({ method: 'POST', url: `${NODES}/5/deactivate` }).flush(null);
    await settle();
    await serve(TREE.filter((n) => n.cd !== 5));
    expect(el.querySelector('button[aria-label="View Project 2 (Z1)"]')).toBeNull();
  });
});
