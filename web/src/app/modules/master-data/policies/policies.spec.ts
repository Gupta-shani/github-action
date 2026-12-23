import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../../core/services/auth.service';
import type { Policy, PolicyOptions, PolicyVersion } from '../services/policies.service';
import { Policies } from './policies';

const API = '/api/v1/policies';
const version = (values: Partial<PolicyVersion>): PolicyVersion => ({
  id: 30,
  no: 1,
  status: 'ACTIVE',
  condition: { attr: 'env.trusted_network', op: 'eq', value: false },
  obligations: {},
  author: 'Policy Author',
  reason: 'First version',
  ...values,
});
const policy = (values: Partial<Policy>): Policy => ({
  id: 1,
  code: 'EXPORT_TRUSTED_ONLY',
  name: 'Downloads only from the office',
  description: null,
  effect: 'DENY',
  permission: 'gis_file.EXPORT',
  roleName: null,
  userName: null,
  nodeName: null,
  versions: [
    version({ id: 32, no: 3, reason: 'Night too' }),
    version({
      id: 31,
      no: 2,
      status: 'RETIRED',
      reason: 'Stricter',
      obligations: { mask_columns: ['mobile'], max_rows: 500 },
    }),
    version({ status: 'RETIRED' }),
  ],
  ...values,
});
const POLICIES = [
  policy({}),
  policy({
    id: 2,
    code: 'OWN_FILES',
    name: 'Only their own files',
    effect: 'REQUIRE',
    permission: 'gis_file.UPDATE',
    roleName: 'Block Officer',
    versions: [
      version({
        id: 40,
        condition: { attr: 'resource.created_by', op: 'eq', ref: 'subject.user_id' },
      }),
    ],
  }),
  policy({
    id: 3,
    code: 'NESTED',
    name: 'Nested rule',
    versions: [
      version({
        id: 50,
        status: 'RETIRED',
        condition: { all: [{ not: { attr: 'node.status', op: 'eq', value: 'OPEN' } }] },
      }),
    ],
  }),
  policy({ id: 4, code: 'EMPTY', name: 'No rule yet', versions: [] }),
];
const OPTIONS: PolicyOptions = {
  attributes: [
    { key: 'subject.user_id', type: 'number' },
    { key: 'node.status', type: 'text' },
    { key: 'env.hour_of_day', type: 'number' },
    { key: 'env.trusted_network', type: 'boolean' },
  ],
  permissions: [
    { code: 'gis_file.EXPORT', attributes: ['created_by', 'status'] },
    { code: 'gis_file.UPDATE', attributes: ['created_by', 'status'] },
  ],
  roles: [{ id: 7, name: 'Block Officer' }],
  users: [{ id: 4, name: 'Meena Devi', username: 'meena.devi' }],
  nodes: [{ cd: 20, level: 2, path: ['Uttar Pradesh', 'Lucknow'] }],
};
const ALL = ['VIEW', 'CREATE', 'UPDATE'].map((a) => `policy_admin.${a}`);

describe('Policies page', () => {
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
    const fixture = TestBed.createComponent(Policies);
    fixture.detectChanges();
    http
      .expectOne((r) => r.method === 'GET' && r.url === API)
      .flush({ rows: POLICIES, total: POLICIES.length });
    http.expectOne(`${API}/options`).flush(OPTIONS);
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
    /** Opens a policy of the list by its name. */
    const choose = (name: string) => {
      [...el.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')]
        .find((button) => button.textContent?.includes(name))!
        .click();
      fixture.detectChanges();
    };
    return { http, fixture, el, press, set, label, settle, choose };
  }

  const reload = (http: HttpTestingController) => {
    http
      .expectOne((r) => r.method === 'GET' && r.url === API)
      .flush({ rows: POLICIES, total: POLICIES.length });
  };

  it('lists the policies and opens the first with its target, versions and rule in words', async () => {
    const { el } = await setup();
    const text = el.textContent!.replace(/\s+/g, ' ');
    expect(el.querySelectorAll('section[aria-label="Policies"] button[aria-pressed]').length).toBe(
      4,
    );
    expect(text).toContain('Access is refused when the rule is true.');
    expect(text).toMatch(/Permission:\s*gis_file\.EXPORT/);
    expect(text).toMatch(/Role:\s*Every role/);
    expect(el.querySelectorAll('section[aria-label="Versions"] tbody tr').length).toBe(3);
    expect(el.querySelector('#rule-sentence')!.textContent!.replace(/\s+/g, ' ')).toContain(
      'Refuse when: Request: from the office network is no',
    );
    expect(text).toContain('No rule yet');
    expect(text).toContain('Not in force');
  });

  it('switches a policy off only with a reason', async () => {
    const { http, el, press, set, label } = await setup();
    label('Switch off version 3').click();
    press('Switch off', 'dialog');
    http.expectNone(`${API}/versions/32/retire`);
    expect(el.querySelectorAll('dialog')[1]!.textContent).toContain('Enter the reason.');
    set('policy-switch-off-reason', 'No longer needed');
    press('Switch off', 'dialog');
    const request = http.expectOne({ method: 'POST', url: `${API}/versions/32/retire` });
    expect(request.request.body).toEqual({ reason: 'No longer needed' });
    request.flush(null);
  });

  it('offers only what the role may do', async () => {
    const { el, label } = await setup(['policy_admin.VIEW']);
    expect(el.textContent).not.toContain('Add policy');
    expect(el.textContent).not.toContain('Save as new version');
    expect(label('Switch off version 3').exists).toBe(false);
    expect(label('Open version 1').exists).toBe(true);
  });

  it('opens a version into the builder with what it hides and limits', async () => {
    const { el, label } = await setup();
    label('Open version 2').click();
    expect(el.querySelector<HTMLInputElement>('#rule-mask')!.value).toBe('mobile');
    expect(el.querySelector<HTMLInputElement>('#rule-max-rows')!.value).toBe('500');
  });

  it('shows a rule that compares two attributes, and offers the columns of the resource', async () => {
    const { el, choose } = await setup();
    choose('Only their own files');
    await new Promise((resolve) => setTimeout(resolve));
    expect(el.querySelector('#rule-sentence')!.textContent!.replace(/\s+/g, ' ')).toContain(
      'Refuse unless: Record: created_by is User: id',
    );
    const offered = [
      ...el.querySelectorAll<HTMLOptionElement>(
        'select[aria-label="Attribute of condition 1"] option',
      ),
    ].map((o) => o.value);
    expect(offered).toContain('resource.status');
  });

  it('shows a rule it cannot edit as it is stored', async () => {
    const { el, choose } = await setup();
    choose('Nested rule');
    expect(el.querySelector('pre')!.textContent).toContain('"not"');
    expect(el.textContent).toContain('No conditions yet.');
  });

  it('writes a typed rule and saves it as the version in force', async () => {
    const { http, fixture, el, press, set, settle, choose } = await setup();
    choose('No rule yet');
    expect(el.textContent).toContain('No version yet.');
    press('Save as new version');
    http.expectNone(`${API}/4/versions`);
    expect(el.textContent).toContain('Add at least one condition.');
    press('Add condition');
    press('Add condition');
    const pick = (name: string, value: string) => {
      const select = el.querySelector<HTMLSelectElement>(`select[aria-label="${name}"]`)!;
      select.value = value;
      select.dispatchEvent(new Event('change'));
      fixture.detectChanges();
    };
    pick('Attribute of condition 2', 'env.hour_of_day');
    pick('Comparison of condition 2', 'lt');
    const value = el.querySelector<HTMLInputElement>('input[aria-label="Value of condition 2"]')!;
    value.value = 'six';
    value.dispatchEvent(new Event('input'));
    set('rule-mode', 'any', 'change');
    set('rule-reason', 'Night rule');
    set('rule-max-rows', '100');
    press('Save as new version');
    http.expectNone(`${API}/4/versions`);
    expect(el.textContent).toContain('Request: hour of day (0-23) needs a number.');
    value.value = '6';
    value.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    press('Save as new version');
    const request = http.expectOne({ method: 'POST', url: `${API}/4/versions` });
    expect(request.request.body).toEqual({
      condition: {
        any: [
          { attr: 'env.trusted_network', op: 'eq', value: false },
          { attr: 'env.hour_of_day', op: 'lt', value: 6 },
        ],
      },
      maskColumns: [],
      maxRows: 100,
      reason: 'Night rule',
    });
    request.flush({ id: 60, no: 1 });
    await settle();
    reload(http);
    await settle();
    expect(el.textContent).toContain('The version is now in force. The one before it is retired.');
  });

  it('does not create a policy aimed at everyone and everything', async () => {
    const { http, el, press, set } = await setup();
    press('Add policy');
    set('policy-code', 'all_off');
    set('policy-name', 'Everything off');
    press('Create', 'dialog');
    http.expectNone({ method: 'POST', url: API });
    expect(el.querySelector('dialog')!.textContent).toContain('can lock every user out');
  });

  it('creates a policy with what it is aimed at', async () => {
    const { http, press, set } = await setup();
    press('Add policy');
    set('policy-code', 'night_export');
    set('policy-name', 'No night exports');
    set('policy-effect', 'REQUIRE', 'change');
    set('policy-permission', 'gis_file.EXPORT', 'change');
    set('policy-role', '7', 'change');
    set('policy-node', '20', 'change');
    press('Create', 'dialog');
    const request = http.expectOne({ method: 'POST', url: API });
    expect(request.request.body).toEqual({
      code: 'NIGHT_EXPORT',
      name: 'No night exports',
      description: '',
      effect: 'REQUIRE',
      permission: 'gis_file.EXPORT',
      roleId: 7,
      nodeCd: 20,
    });
    request.flush({ id: 9 });
  });
});
