import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { ReviewedUser } from '../services/roles.service';
import { AccessReview } from './access-review';

const API = '/api/v1/access-review';
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const user = (values: Partial<ReviewedUser>): ReviewedUser => ({
  userId: 1,
  userName: 'Meena Devi',
  username: 'meena.devi',
  roles: ['Block Officer', 'Surveyor'],
  places: 'Bakshi Ka Talab',
  since: '2026-04-01T00:00:00Z',
  lastSignIn: ago(2),
  ...values,
});
const ROWS = [
  user({
    userId: 3,
    userName: 'Never Signed',
    username: 'never',
    roles: ['Viewer'],
    lastSignIn: null,
  }),
  user({
    userId: 2,
    userName: 'Old Timer',
    username: 'old.timer',
    roles: ['Admin'],
    lastSignIn: ago(200),
  }),
  user({}),
];

describe('Access review page', () => {
  async function setup(rows = ROWS, total = rows.length) {
    HTMLDialogElement.prototype.showModal ??= function () {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close ??= function () {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(AccessReview);
    fixture.detectChanges();
    const list = http.expectOne((r) => r.url === API);
    expect(list.request.params.get('unused')).toBe('false');
    list.flush({ rows, total });
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve));
      await fixture.whenStable();
      fixture.detectChanges();
    };
    await settle();
    const el = fixture.nativeElement as HTMLElement;
    const set = (id: string, value: string, event = 'input') => {
      const input = el.querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`)!;
      input.value = value;
      input.dispatchEvent(new Event(event));
      fixture.detectChanges();
    };
    const names = () =>
      [...el.querySelectorAll('tbody tr td:first-child')].map((td) =>
        td.textContent!.replace(/\s+/g, ' ').trim(),
      );
    return { http, fixture, el, set, names, settle };
  }

  it('asks the server for 25 users a page, and for the first page of a new search', async () => {
    const many = Array.from({ length: 25 }, (_, i) =>
      user({ userId: i + 1, userName: `User ${i + 1}`, username: `user${i + 1}` }),
    );
    const { http, el, set, names, settle } = await setup(many, 60);
    expect(names().length).toBe(25);
    expect(el.textContent).toContain('1–25 of 60');
    [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Next')!.click();
    const next = http.expectOne((r) => r.url === API);
    expect(next.request.params.get('offset')).toBe('25');
    next.flush({ rows: [user({ userId: 11, userName: 'User 11' })], total: 60 });
    await settle();
    expect(names()[0]).toContain('User 11');
    set('review-search', 'User 2');
    await new Promise((resolve) => setTimeout(resolve, 300));
    const searched = http.expectOne((r) => r.url === API);
    expect([searched.request.params.get('q'), searched.request.params.get('offset')]).toEqual([
      'User 2',
      '0',
    ]);
    searched.flush({ rows: [user({ userId: 2, userName: 'User 2' })], total: 1 });
    await settle();
    expect(el.textContent).toContain('1–1 of 1');
    expect(names()[0]).toContain('User 2');
  });

  it('lists who holds a role, with the roles on one line and "Never" for someone who never signed in', async () => {
    const { el, names } = await setup();
    expect(names()).toEqual(['Never Signednever', 'Old Timerold.timer', 'Meena Devimeena.devi']);
    const first = el.querySelector('tbody tr')!.textContent!.replace(/\s+/g, ' ');
    expect(first).toContain('Never');
    const last = [...el.querySelectorAll('tbody tr')][2]!.textContent!.replace(/\s+/g, ' ');
    expect(last).toContain('Block Officer, Surveyor');
    expect(last).toContain('Bakshi Ka Talab');
  });

  it('asks the server for only the users unused for 90 days, then for all again', async () => {
    const { http, set, names, settle } = await setup();
    set('review-show', 'unused', 'change');
    const unused = http.expectOne((r) => r.url === API);
    expect(unused.request.params.get('unused')).toBe('true');
    unused.flush({ rows: ROWS.slice(0, 2), total: 2 });
    await settle();
    expect(names()).toEqual(['Never Signednever', 'Old Timerold.timer']);
    set('review-show', 'all', 'change');
    http
      .expectOne((r) => r.url === API && r.params.get('unused') === 'false')
      .flush({ rows: ROWS, total: 3 });
    await settle();
    expect(names().length).toBe(3);
  });

  it('shows what the roles of a user allow', async () => {
    const { http, el, settle } = await setup();
    el.querySelector<HTMLButtonElement>('button[aria-label="What Meena Devi can do"]')!.click();
    http.expectOne(`${API}/1/effective`).flush([
      { resource: 'GIS files', actions: ['Create', 'View'] },
      { resource: 'Layer styles', actions: ['Update'] },
    ]);
    await settle();
    const dialog = el.querySelector('dialog')!;
    expect(dialog.hasAttribute('open')).toBe(true);
    const text = dialog.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('What Meena Devi can do');
    expect(text).toContain('GIS filesCreate, View');
    expect(text).toContain('Layer stylesUpdate');
  });

  it('says so when the API refuses the user (outside the area)', async () => {
    const { http, el, settle } = await setup();
    el.querySelector<HTMLButtonElement>('button[aria-label="What Meena Devi can do"]')!.click();
    http
      .expectOne(`${API}/1/effective`)
      .flush(
        { message: 'This user works outside your area' },
        { status: 403, statusText: 'Forbidden' },
      );
    await settle();
    expect(el.querySelector('dialog [role="alert"]')!.textContent).toContain('outside your area');
  });
});
