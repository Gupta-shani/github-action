import { formProblems, SurveyFormPage } from './survey-form';
import type { SurveyForm } from '../../../core/services/survey.service';
import { mount } from '../testing';

const FORM: SurveyForm = {
  id: 1,
  type: 'SCHEME',
  version: 1,
  status: 'PUBLISHED',
  name: 'School survey',
  nameHi: null,
  maxDistanceM: 100,
  maxAccuracyM: 30,
  updatedAt: '2026-11-19T10:00:00Z',
  updatedBy: 'Shani',
  publishedAt: '2026-11-19T10:00:00Z',
  publishedBy: 'Shani',
  fields: [
    {
      key: 'school',
      label: 'School name',
      source: 'FILE',
      attribute: 'SCHOOL',
      type: 'TEXT',
      access: 'EDITABLE',
      required: true,
    },
    {
      key: 'building',
      label: 'Building',
      source: 'NEW',
      type: 'SELECT',
      access: 'EDITABLE',
      required: true,
      options: [{ value: 'pucca', label: 'Pucca' }],
    },
  ],
};

describe('Survey form page', () => {
  it('shows the published form read-only to someone who may only see it', async () => {
    const { http, el, settle } = mount(SurveyFormPage);
    http
      .expectOne('/api/v1/survey/form?type=SCHEME')
      .flush({ published: FORM, draft: null, canEdit: false });
    await settle();
    expect(el.textContent).toContain('Published version 1');
    expect(el.textContent).toContain('File: SCHOOL');
    expect(el.textContent).toContain('One choice');
    expect(el.textContent).not.toContain('Edit the form');
    http.expectNone('/api/v1/survey/form/attributes');
  });

  it('edits a copy of the published form, adds a field, saves the draft and publishes it', async () => {
    const { http, el, settle, button, type, choose } = mount(SurveyFormPage);
    http
      .expectOne('/api/v1/survey/form?type=SCHEME')
      .flush({ published: FORM, draft: null, canEdit: true });
    await settle();
    http
      .expectOne('/api/v1/survey/form/attributes')
      .flush([{ name: 'SCHOOL', type: 'string', layers: 1 }]);
    await settle();
    button('Edit the form').click();
    await settle();
    expect(el.querySelectorAll('fieldset').length).toBe(2);
    button('Add field').click();
    await settle();
    type(
      '#label-' +
        el.querySelectorAll('fieldset')[2]!.querySelector('input[id^=label-]')!.id.slice(6),
      'Floors',
    );
    choose(
      '#' + el.querySelectorAll('fieldset')[2]!.querySelector('select[id^=type-]')!.id,
      'INTEGER',
    );
    await settle();
    button('Publish').click();
    const save = http.expectOne('/api/v1/survey/form/draft?type=SCHEME');
    expect(save.request.method).toBe('PUT');
    expect(
      save.request.body.fields.map((f: { label: string; type: string }) => [f.label, f.type]),
    ).toEqual([
      ['School name', 'TEXT'],
      ['Building', 'SELECT'],
      ['Floors', 'INTEGER'],
    ]);
    expect(save.request.body.fields[1].options).toEqual([{ value: 'pucca', label: 'Pucca' }]);
    save.flush({ ...FORM, status: 'DRAFT', version: 2 });
    await settle();
    http.expectOne('/api/v1/survey/form/draft/publish?type=SCHEME').flush({ ...FORM, version: 2 });
    await settle();
    http
      .expectOne('/api/v1/survey/form?type=SCHEME')
      .flush({ published: { ...FORM, version: 2 }, draft: null, canEdit: true });
    await settle();
    expect(el.querySelector('[role=status]')!.textContent).toContain(
      'Scheme form version 2 is published',
    );
    expect(el.textContent).toContain('Published version 2');
  });

  it('gives a new field a key no other field has, also after a field was removed', async () => {
    const { http, el, settle, button } = mount(SurveyFormPage);
    http
      .expectOne('/api/v1/survey/form?type=SCHEME')
      .flush({ published: FORM, draft: null, canEdit: true });
    await settle();
    http.expectOne('/api/v1/survey/form/attributes').flush([]);
    await settle();
    button('Edit the form').click();
    await settle();
    button('Add field').click();
    button('Add field').click();
    await settle();
    const removedKey = el.querySelectorAll<HTMLInputElement>('input[id^=key-]')[0]!.value;
    el.querySelectorAll('fieldset')[0]!
      .querySelectorAll<HTMLButtonElement>('button')
      .forEach((b) => b.textContent?.trim() === 'Remove' && b.click());
    await settle();
    button('Add field').click();
    await settle();
    const keys = [...el.querySelectorAll<HTMLInputElement>('input[id^=key-]')].map((k) => k.value);
    // Every new field has its own key, never one a removed field had (answers on plots are kept under the key).
    expect(keys[0]).toBe('building');
    expect(keys.slice(1).every((key) => /^field_[a-z0-9]+$/.test(key))).toBe(true);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).not.toContain(removedKey);
  });

  it('shows what the API refuses', async () => {
    const { http, el, settle, button } = mount(SurveyFormPage);
    http
      .expectOne('/api/v1/survey/form?type=SCHEME')
      .flush({ published: null, draft: { ...FORM, status: 'DRAFT' }, canEdit: true });
    await settle();
    http.expectOne('/api/v1/survey/form/attributes').flush([]);
    await settle();
    button('Save draft').click();
    http
      .expectOne('/api/v1/survey/form/draft?type=SCHEME')
      .flush(
        { message: 'Two fields have the same key' },
        { status: 400, statusText: 'Bad Request' },
      );
    await settle();
    expect(el.querySelector('[role=alert]')!.textContent).toContain('Two fields have the same key');
  });

  it('refuses a distance under 5 m or a GPS limit out of range before sending anything', async () => {
    const { http, el, settle, button, type } = mount(SurveyFormPage);
    http
      .expectOne('/api/v1/survey/form?type=SCHEME')
      .flush({ published: null, draft: { ...FORM, status: 'DRAFT' }, canEdit: true });
    await settle();
    http.expectOne('/api/v1/survey/form/attributes').flush([]);
    await settle();
    type('#form-distance', '4');
    button('Save draft').click();
    await settle();
    http.expectNone('/api/v1/survey/form/draft?type=SCHEME');
    expect(el.querySelector('#form-distance-problem')!.textContent).toContain(
      'Enter a whole number of 5 or more.',
    );
    // No highest distance: the admin decides.
    type('#form-distance', '186935');
    type('#form-accuracy', '0');
    await settle();
    expect(el.querySelector('#form-distance-problem')).toBeNull();
    button('Save draft').click();
    await settle();
    http.expectNone('/api/v1/survey/form/draft?type=SCHEME');
    expect(el.querySelector('#form-accuracy-problem')!.textContent).toContain('from 1 to 500');
    type('#form-accuracy', '20');
    button('Save draft').click();
    const save = http.expectOne('/api/v1/survey/form/draft?type=SCHEME');
    expect([save.request.body.maxDistanceM, save.request.body.maxAccuracyM]).toEqual([186935, 20]);
  });

  it('lists what to fix at the top on Save, marks each box, and takes the person to it', async () => {
    const { http, el, settle, button, type } = mount(SurveyFormPage);
    http
      .expectOne('/api/v1/survey/form?type=SCHEME')
      .flush({ published: null, draft: { ...FORM, status: 'DRAFT' }, canEdit: true });
    await settle();
    http.expectOne('/api/v1/survey/form/attributes').flush([]);
    await settle();
    const [, building] = [...el.querySelectorAll('fieldset')];
    const label = building!.querySelector<HTMLInputElement>('input[id^=label-]')!;
    const options = building!.querySelector<HTMLTextAreaElement>('textarea')!;
    type('#' + label.id, ' ');
    type('#' + options.id, '');
    await settle();
    // Nothing is said before the person leaves the box or presses Save.
    expect(el.querySelector('#' + label.id + '-problem')).toBeNull();
    button('Publish').click();
    await settle();
    await new Promise((resolve) => setTimeout(resolve));
    http.expectNone('/api/v1/survey/form/draft?type=SCHEME');
    const summary = el.querySelector('#form-alert [role=alert]')!;
    const said = summary.textContent!.replace(/\s+/g, ' ');
    expect(said).toContain('Fix 2 things before saving:');
    expect(said).toContain('Field 2: Enter a label.');
    expect(said).toContain('Add at least one choice, one per line.');
    expect(document.activeElement!.id).toBe('form-alert');
    expect(label.classList).toContain('is-invalid');
    expect(label.getAttribute('aria-invalid')).toBe('true');
    expect(el.querySelector('#' + label.id + '-problem')!.textContent).toContain('Enter a label.');
    summary.querySelector('button')!.click();
    expect(document.activeElement).toBe(label);
    // Fixed boxes lose their message as the person types.
    type('#' + label.id, 'Building');
    type('#' + options.id, 'pucca | Pucca');
    await settle();
    expect(el.querySelector('#form-alert [role=alert]')).toBeNull();
    expect(label.classList).not.toContain('is-invalid');
  });

  it('says what is wrong with a text box as soon as the person leaves it', async () => {
    const { http, el, settle, type } = mount(SurveyFormPage);
    http
      .expectOne('/api/v1/survey/form?type=SCHEME')
      .flush({ published: null, draft: { ...FORM, status: 'DRAFT' }, canEdit: true });
    await settle();
    http.expectOne('/api/v1/survey/form/attributes').flush([]);
    await settle();
    const key = el.querySelector<HTMLInputElement>('input[id^=key-]')!;
    type('#' + key.id, 'Plot Area');
    key.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await settle();
    expect(el.querySelector('#' + key.id + '-problem')!.textContent).toContain(
      'Use small letters a to z',
    );
    // Other boxes stay quiet until they are left too.
    expect(el.querySelectorAll('.is-invalid').length).toBe(1);
  });

  it('opens every field with its own settings chosen in the boxes (not the first choice of each list)', async () => {
    const level = {
      key: 'level',
      label: 'Level',
      source: 'FILE',
      attribute: 'LEVEL',
      type: 'TEXT',
      access: 'READ_ONLY',
      required: false,
    } as const;
    const { http, el, settle, button } = mount(SurveyFormPage);
    http.expectOne('/api/v1/survey/form?type=SCHEME').flush({
      published: { ...FORM, fields: [...FORM.fields, level] },
      draft: null,
      canEdit: true,
    });
    await settle();
    http.expectOne('/api/v1/survey/form/attributes').flush([
      { name: 'BLOCK', type: 'string', layers: 1 },
      { name: 'LEVEL', type: 'string', layers: 1 },
      { name: 'SCHOOL', type: 'string', layers: 1 },
    ]);
    await settle();
    button('Edit the form').click();
    await settle();
    const [school, building, levelBox] = [...el.querySelectorAll('fieldset')];
    const value = (box: Element, prefix: string) =>
      box.querySelector<HTMLSelectElement>(`select[id^=${prefix}-]`)!.value;
    expect(value(school!, 'attr')).toBe('SCHOOL');
    expect(value(school!, 'access')).toBe('EDITABLE');
    expect(value(building!, 'type')).toBe('SELECT');
    expect(value(building!, 'source')).toBe('NEW');
    expect(value(levelBox!, 'attr')).toBe('LEVEL');
    expect(value(levelBox!, 'access')).toBe('READ_ONLY');
  });
});

describe('formProblems', () => {
  const draft = (id: number, field: Partial<SurveyForm['fields'][number]>, options = '') => ({
    id,
    options,
    field: {
      key: `f${id}`,
      label: `Field ${id}`,
      source: 'NEW' as const,
      type: 'TEXT' as const,
      access: 'EDITABLE' as const,
      required: false,
      ...field,
    },
  });
  const check = (...fields: ReturnType<typeof draft>[]) =>
    formProblems({ name: 'Form', maxDistanceM: 100, maxAccuracyM: 30, fields }).map(
      (p) => `${p.id}: ${p.message}`,
    );

  it('finds nothing in a good form', () => {
    expect(check(draft(1, {}), draft(2, { type: 'SELECT' }, 'a | A\nb | B'))).toEqual([]);
  });

  it('checks the form name and both limits', () => {
    expect(
      formProblems({ name: ' ', maxDistanceM: 4.5, maxAccuracyM: 501, fields: [] }).map(
        (p) => p.id,
      ),
    ).toEqual(['form-name', 'form-distance', 'form-accuracy']);
  });

  it('checks keys: empty, wrong letters, used twice, or a file attribute name', () => {
    expect(
      check(
        draft(1, { key: '' }),
        draft(2, { key: '2nd' }),
        draft(3, { key: 'same' }),
        draft(4, { key: 'same' }),
        draft(5, { source: 'FILE', attribute: 'ward' }),
        draft(6, { key: 'ward' }),
      ),
    ).toEqual([
      'key-1: Enter a key.',
      'key-2: Use small letters a to z, numbers and _ only, starting with a letter (for example plot_area).',
      'key-4: Another field already uses this key. Choose another.',
      'key-6: A file attribute field already uses this name. Choose another key.',
    ]);
  });

  it('checks the attribute of a file field, read once only (photos and notes read nothing)', () => {
    expect(
      check(
        draft(1, { source: 'FILE' }),
        draft(2, { source: 'FILE', attribute: 'WARD' }),
        draft(3, { source: 'FILE', attribute: 'WARD' }),
      ),
    ).toEqual([
      'attr-1: Choose the attribute this field reads from the files.',
      'attr-3: Another field already reads this attribute.',
    ]);
  });

  it('checks choices, number ranges, photo counts and rules', () => {
    expect(
      check(
        draft(1, { type: 'SELECT' }, '  \n'),
        draft(2, { type: 'MULTI_SELECT' }, 'a | A\na | Again'),
        draft(3, { type: 'INTEGER', min: 10, max: 2 }),
        draft(4, { type: 'PHOTO', minPhotos: 6 }),
        draft(5, { type: 'PHOTO', maxPhotos: 31 }),
        draft(6, { showWhen: { field: 'gone', op: 'eq', value: 'x' } }),
        draft(7, { requiredWhen: { field: 'f7', op: 'empty' } }),
      ),
    ).toEqual([
      'options-1: Add at least one choice, one per line.',
      'options-2: Two choices have the same value. Give each choice its own value.',
      'max-3: The largest must not be less than the smallest.',
      'minp-4: The fewest photos cannot be more than the most photos (5 when that box is empty).',
      'maxp-5: Enter 30 or less.',
      'showWhen-6: The field this rule depends on is no longer on the form. Choose it again.',
      'requiredWhen-7: The field this rule depends on is no longer on the form. Choose it again.',
    ]);
  });
});

describe('Survey form page: scheme and village forms', () => {
  it('opens the village form on its own tab, and saves and publishes it as the village form', async () => {
    const { http, el, settle, button } = mount(SurveyFormPage);
    http
      .expectOne('/api/v1/survey/form?type=SCHEME')
      .flush({ published: FORM, draft: null, canEdit: true });
    await settle();
    http.expectOne('/api/v1/survey/form/attributes').flush([]);
    await settle();
    expect(button('Scheme form').getAttribute('aria-selected')).toBe('true');
    button('Village form').click();
    await settle();
    const village = {
      ...FORM,
      id: 9,
      type: 'VILLAGE' as const,
      version: 4,
      name: 'Village survey',
      fields: [FORM.fields[1]!],
    };
    http
      .expectOne('/api/v1/survey/form?type=VILLAGE')
      .flush({ published: village, draft: null, canEdit: true });
    await settle();
    // The file attributes are the same for both forms: read once.
    http.expectNone('/api/v1/survey/form/attributes');
    expect(button('Village form').getAttribute('aria-selected')).toBe('true');
    expect(el.textContent).toContain('Published version 4');
    expect(el.textContent).toContain('Village survey');
    expect(el.textContent).not.toContain('School name');
    button('Edit the form').click();
    await settle();
    button('Publish').click();
    const save = http.expectOne('/api/v1/survey/form/draft?type=VILLAGE');
    expect(save.request.body.name).toBe('Village survey');
    save.flush({ ...village, status: 'DRAFT', version: 5 });
    await settle();
    http
      .expectOne('/api/v1/survey/form/draft/publish?type=VILLAGE')
      .flush({ ...village, version: 5 });
    await settle();
    http
      .expectOne('/api/v1/survey/form?type=VILLAGE')
      .flush({ published: { ...village, version: 5 }, draft: null, canEdit: true });
    await settle();
    expect(el.querySelector('[role=status]')!.textContent).toContain(
      'Village form version 5 is published',
    );
  });

  it('keeps changes not saved yet: the other form opens only after Save or Discard', async () => {
    const { http, el, settle, button } = mount(SurveyFormPage);
    http
      .expectOne('/api/v1/survey/form?type=SCHEME')
      .flush({ published: FORM, draft: null, canEdit: true });
    await settle();
    http.expectOne('/api/v1/survey/form/attributes').flush([]);
    await settle();
    button('Edit the form').click();
    await settle();
    // Opening the editor alone changes nothing: the other form still opens.
    button('Add field').click();
    await settle();
    button('Village form').click();
    await settle();
    http.expectNone('/api/v1/survey/form?type=VILLAGE');
    expect(el.textContent).toContain(
      'Save or discard the changes to this form before opening the other form.',
    );
    expect(button('Scheme form').getAttribute('aria-selected')).toBe('true');
    expect(el.querySelectorAll('fieldset').length).toBe(3);
  });

  it('opens straight on the village form from the address (?type=village)', async () => {
    const { ActivatedRoute, convertToParamMap } = await import('@angular/router');
    const { http, settle } = mount(SurveyFormPage, [
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { queryParamMap: convertToParamMap({ type: 'village' }) } },
      },
    ]);
    http
      .expectOne('/api/v1/survey/form?type=VILLAGE')
      .flush({ published: null, draft: null, canEdit: false });
    await settle();
  });
});
