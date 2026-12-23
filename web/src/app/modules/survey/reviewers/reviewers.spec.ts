import { vi } from 'vitest';
import { mount } from '../testing';
import { Reviewers } from './reviewers';

const API = '/api/v1/survey/reviewers';
const row = (over: object = {}) => ({
  zoneCd: 20,
  zoneName: 'Lucknow',
  schemeCd: 30,
  schemeName: 'Bakshi Ka Talab',
  on: true,
  waiting: 0,
  reviewers: 1,
  names: ['Ravi Test'],
  changedAt: null,
  changedReason: null,
  changedBy: null,
  canChange: true,
  village: false,
  ...over,
});
const page = (rows: object[], total = rows.length) => ({
  rows,
  total,
  page: 1,
  pageSize: 25,
  counts: { modeOnNoReviewer: 3, waitingNoReviewer: 1, all: total },
});
const panelOf = (over: object = {}) => ({
  schemeCd: 30,
  schemeName: 'Bakshi Ka Talab',
  zoneCd: 20,
  zoneName: 'Lucknow',
  on: true,
  waiting: 0,
  canChange: true,
  reviewers: [
    {
      userId: 10,
      fullName: 'Meera Test',
      designation: 'Reviewer',
      addedBy: 'Shani',
      addedAt: '2026-11-24T07:00:00Z',
      canReview: true,
    },
    {
      userId: 11,
      fullName: 'Ravi Test',
      designation: null,
      addedBy: 'Shani',
      addedAt: '2026-11-24T07:00:00Z',
      canReview: false,
    },
  ],
  ...over,
});

describe('Reviewers screen', () => {
  const open = async (rows: object[] = [row()], total = rows.length) => {
    const screen = mount(Reviewers);
    screen.http.expectOne((r) => r.url === `${API}/schemes`).flush(page(rows, total));
    screen.http.expectOne(`${API}/zones`).flush([{ zoneCd: 20, name: 'Lucknow' }]);
    await screen.settle();
    return screen;
  };
  const text = (el: HTMLElement) => el.textContent!.replace(/\s+/g, ' ');
  const click = (el: HTMLElement, label: string) =>
    [...el.querySelectorAll<HTMLElement>('button, a')]
      .find((b) => b.textContent!.trim() === label)!
      .click();

  it('lists one page of schemes with their mode, reviewers and waiting surveys, and the attention counts', async () => {
    const { el, http } = await open(
      [
        row({ names: ['Ravi Test', 'Meera Test'], reviewers: 3, waiting: 2 }),
        row({ schemeCd: 31, schemeName: 'Malihabad', reviewers: 0, names: [] }),
      ],
      10432,
    );
    const rows = el.querySelectorAll('tbody tr');
    expect(rows.length).toBe(2);
    expect(text(rows[0] as HTMLElement)).toContain('Ravi Test');
    expect(text(rows[0] as HTMLElement)).toContain('+1');
    expect(text(rows[1] as HTMLElement)).toContain('No reviewer');
    expect(text(el)).toContain('1–25 of 10,432');
    expect(text(el)).toContain('Mode on, no reviewer (3)');
    expect(text(el)).toContain('Waiting, no reviewer (1)');
    http.verify();
  });

  it('asks the server for the zone chosen and goes back to the first page', async () => {
    const { el, http, settle } = await open();
    const zone = el.querySelector<HTMLSelectElement>('#rv-zone')!;
    zone.value = '20';
    zone.dispatchEvent(new Event('change'));
    const request = http.expectOne((r) => r.url === `${API}/schemes`);
    expect(request.request.params.get('zoneCd')).toBe('20');
    expect(request.request.params.get('page')).toBe('1');
    request.flush(page([row()]));
    await settle();
  });

  it('finds the villages with the zone filter and labels them as villages', async () => {
    const { el, http, settle } = await open();
    const zone = el.querySelector<HTMLSelectElement>('#rv-zone')!;
    expect([...zone.options].map((o) => o.textContent!.trim())).toEqual([
      'All zones',
      'Lucknow',
      'Villages',
    ]);
    zone.value = 'village';
    zone.dispatchEvent(new Event('change'));
    const request = http.expectOne((r) => r.url === `${API}/schemes`);
    expect(request.request.params.get('kind')).toBe('village');
    expect(request.request.params.has('zoneCd')).toBe(false);
    request.flush(
      page([
        row({
          zoneCd: null,
          zoneName: null,
          schemeCd: -34,
          schemeName: 'Village V4',
          village: true,
        }),
      ]),
    );
    await settle();
    const cells = text(el.querySelector('tbody tr') as HTMLElement);
    expect(cells).toContain('Village V4');
    expect(cells).toContain('Village ID #34');
  });

  it('waits for a pause in typing before it searches', async () => {
    const { el, http } = await open();
    vi.useFakeTimers();
    try {
      const input = el.querySelector<HTMLInputElement>('#rv-q')!;
      for (const word of ['a', 'am', 'amb']) {
        input.value = word;
        input.dispatchEvent(new Event('input'));
      }
      http.expectNone((r) => r.url === `${API}/schemes`);
      await vi.advanceTimersByTimeAsync(400);
      expect(http.expectOne((r) => r.url === `${API}/schemes`).request.params.get('q')).toBe('amb');
    } finally {
      vi.useRealTimers();
    }
  });

  it('will not turn reviewer mode on for a scheme with nobody listed, and offers to assign one', async () => {
    const { el, http, settle } = await open([row({ on: false, reviewers: 0, names: [] })]);
    click(el, 'Turn on');
    await settle();
    expect(text(el)).toContain('Reviewer mode cannot be turned on yet');
    expect(text(el)).toContain(
      'Please assign a reviewer first on this scheme, then turn on reviewer mode.',
    );
    http.expectNone(`/api/v1/survey/review-modes/30`);
    click(el, 'Assign reviewer');
    await settle();
    http.expectOne(`${API}/schemes/30`).flush(panelOf({ reviewers: [] }));
  });

  it('will not turn reviewer mode off while surveys wait, and points to Data To review', async () => {
    const { el, http, settle } = await open([row({ waiting: 2 })]);
    click(el, 'Turn off');
    await settle();
    expect(text(el)).toContain(
      '2 surveys are pending for review in this scheme. Please review them first, then turn off reviewer mode.',
    );
    expect(el.querySelector('a[href="/survey/submissions"]')?.textContent).toContain(
      'Open Data To review',
    );
    http.expectNone('/api/v1/survey/review-modes/30');
  });

  it('turns reviewer mode off with a reason', async () => {
    const { el, http, settle } = await open([row()]);
    click(el, 'Turn off');
    await settle();
    const ask = () =>
      [...el.querySelectorAll<HTMLButtonElement>('dialog[open] button')].find(
        (b) => b.textContent!.trim() === 'Turn off',
      )!;
    ask().click();
    await settle();
    expect(text(el)).toContain('Give the reason for the switch');
    http.expectNone('/api/v1/survey/review-modes/30');
    const reason = el.querySelector<HTMLTextAreaElement>('#rv-mode-reason')!;
    reason.value = 'pilot over';
    reason.dispatchEvent(new Event('input'));
    ask().click();
    const put = http.expectOne('/api/v1/survey/review-modes/30');
    expect(put.request.body).toEqual({ on: false, reason: 'pilot over' });
    put.flush({ schemeCd: 30, on: false });
    await settle();
    http.expectOne((r) => r.url === `${API}/schemes`).flush(page([row({ on: false })]));
    await settle();
    expect(text(el)).toContain('Reviewer mode is off for Bakshi Ka Talab.');
  });

  it('will not remove the last reviewer while surveys wait', async () => {
    const { el, http, settle } = await open([row({ waiting: 3 })]);
    click(el, 'Reviewers');
    await settle();
    http
      .expectOne(`${API}/schemes/30`)
      .flush(panelOf({ waiting: 3, reviewers: [panelOf().reviewers[0]] }));
    await settle();
    const reason = el.querySelector<HTMLInputElement>('#rv-panel-reason')!;
    reason.value = 'left';
    reason.dispatchEvent(new Event('input'));
    click(el, 'Remove');
    await settle();
    expect(text(el)).toContain(
      '3 surveys are pending for review in this scheme. Please review them first, then remove the reviewer.',
    );
    http.expectNone((r) => r.method === 'DELETE');
  });

  it('will not remove the only reviewer who can review while reviewer mode is on; one who cannot review can go', async () => {
    const { el, http, settle } = await open();
    click(el, 'Reviewers');
    await settle();
    http.expectOne(`${API}/schemes/30`).flush(panelOf());
    await settle();
    const reason = el.querySelector<HTMLInputElement>('#rv-panel-reason')!;
    reason.value = 'left';
    reason.dispatchEvent(new Event('input'));
    el.querySelector<HTMLButtonElement>('button[aria-label="Remove Meera Test"]')!.click();
    await settle();
    expect(text(el)).toContain(
      'This is the only reviewer who can review surveys of this scheme, and reviewer mode is on.',
    );
    http.expectNone((r) => r.method === 'DELETE');
    el.querySelector<HTMLButtonElement>('button[aria-label="Remove Ravi Test"]')!.click();
    http
      .expectOne((r) => r.method === 'DELETE' && r.url === `${API}/schemes/30/11`)
      .flush({ schemeCd: 30, userId: 11 });
    await settle();
  });

  it('removes a reviewer while surveys wait when another reviewer stays, and says why a reason is needed first', async () => {
    const { el, http, settle } = await open([row({ waiting: 3 })]);
    click(el, 'Reviewers');
    await settle();
    const [meera, ravi] = panelOf().reviewers;
    http
      .expectOne(`${API}/schemes/30`)
      .flush(panelOf({ waiting: 3, reviewers: [meera, { ...ravi, canReview: true }] }));
    await settle();
    el.querySelector<HTMLButtonElement>('button[aria-label="Remove Meera Test"]')!.click();
    await settle();
    expect(text(el)).toContain('Give the reason for this change');
    http.expectNone((r) => r.method === 'DELETE');
    const reason = el.querySelector<HTMLInputElement>('#rv-panel-reason')!;
    reason.value = 'moved';
    reason.dispatchEvent(new Event('input'));
    el.querySelector<HTMLButtonElement>('button[aria-label="Remove Meera Test"]')!.click();
    const del = http.expectOne((r) => r.method === 'DELETE');
    expect(del.request.url).toBe(`${API}/schemes/30/10`);
    expect(del.request.params.get('reason')).toBe('moved');
    del.flush({ schemeCd: 30, userId: 10 });
    await settle();
  });

  it('shows what the server refuses, in its own words', async () => {
    const { el, http, settle } = await open();
    click(el, 'Reviewers');
    await settle();
    http.expectOne(`${API}/schemes/30`).flush(panelOf());
    await settle();
    const reason = el.querySelector<HTMLInputElement>('#rv-panel-reason')!;
    reason.value = 'x';
    reason.dispatchEvent(new Event('input'));
    el.querySelector<HTMLButtonElement>('button[aria-label="Remove Ravi Test"]')!.click();
    http
      .expectOne((r) => r.method === 'DELETE')
      .flush({ message: 'Already gone' }, { status: 409, statusText: 'Conflict' });
    await settle();
    expect(el.querySelector('dialog[open] [role=alert]')?.textContent).toContain('Already gone');
  });

  it('assigns one reviewer to every scheme the filters match, after showing what would change', async () => {
    const { el, http, settle } = await open(
      [row(), row({ schemeCd: 31, schemeName: 'Malihabad' })],
      840,
    );
    const all = el.querySelector<HTMLInputElement>('thead input[type=checkbox]')!;
    all.checked = true;
    all.dispatchEvent(new Event('change'));
    await settle();
    expect(text(el)).toContain('2 selected.');
    click(el, 'Select all 840 matching the filters');
    await settle();
    expect(text(el)).toContain('All 840 schemes matching the filters are selected.');
    click(el, 'Assign reviewer to these schemes');
    await settle();
    expect(text(el)).toContain('Assign a reviewer to 840 schemes');
    // pick a person
    const input = el.querySelector<HTMLInputElement>(
      '#bulkDialog input, dialog[open] input[role=combobox]',
    )!;
    input.dispatchEvent(new Event('focus'));
    http
      .expectOne((r) => r.url === `${API}/people`)
      .flush([{ userId: 10, fullName: 'Meera Test', designation: 'Reviewer' }]);
    await settle();
    el.querySelector<HTMLElement>('dialog[open] [role=option]')!.click();
    const preview = http.expectOne(`${API}/bulk/preview`);
    expect(preview.request.body.userId).toBe(10);
    // The filter names the schemes to change; the page on view is not part of it.
    expect(preview.request.body.filter).not.toHaveProperty('page');
    expect(preview.request.body.schemeCds).toBeUndefined();
    preview.flush({ total: 840, already: 2, noAccess: 30, add: 808 });
    await settle();
    expect(text(el)).toContain('808 schemes will get this reviewer.');
    expect(text(el)).toContain('30 are skipped: this person cannot review there.');
    expect(text(el)).toContain('One log row is written for the whole change.');
    click(el, 'Assign');
    await settle();
    expect(text(el)).toContain('Give the reason for this change');
    const reason = el.querySelector<HTMLTextAreaElement>('#rv-bulk-reason')!;
    reason.value = 'zone 14';
    reason.dispatchEvent(new Event('input'));
    [...el.querySelectorAll<HTMLButtonElement>('dialog[open] button')]
      .find((b) => b.textContent!.trim() === 'Assign')!
      .click();
    const bulk = http.expectOne(`${API}/bulk`);
    expect(bulk.request.body).toMatchObject({ userId: 10, reason: 'zone 14' });
    bulk.flush({ total: 840, already: 2, noAccess: 30, add: 808 });
    await settle();
    http.expectOne((r) => r.url === `${API}/schemes`).flush(page([row()]));
    await settle();
    expect(text(el)).toContain('Meera Test was listed as a reviewer of 808 schemes.');
  });
});
