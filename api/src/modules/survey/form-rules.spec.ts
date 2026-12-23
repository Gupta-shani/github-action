import { describe, expect, it } from 'vitest';
import {
  changed,
  checkFields,
  checkValues,
  fieldsOfFile,
  type FormField,
} from './form-rules.js';

const FIELDS: FormField[] = checkFields([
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
    key: 'level',
    label: 'Level',
    source: 'FILE',
    attribute: 'LEVEL',
    type: 'TEXT',
    access: 'READ_ONLY',
    required: false,
  },
  {
    key: 'code',
    label: 'Code',
    source: 'FILE',
    attribute: 'CODE',
    type: 'TEXT',
    access: 'HIDDEN',
    required: false,
  },
  {
    key: 'students',
    label: 'Students',
    source: 'FILE',
    attribute: 'STUDENTS',
    type: 'INTEGER',
    access: 'EDITABLE',
    required: false,
    min: 0,
    max: 10000,
  },
  {
    key: 'building',
    label: 'Building',
    source: 'NEW',
    type: 'SELECT',
    access: 'EDITABLE',
    required: true,
    options: [
      { value: 'pucca', label: 'Pucca' },
      { value: 'kutcha', label: 'Kutcha' },
    ],
  },
  {
    key: 'floors',
    label: 'Floors',
    source: 'NEW',
    type: 'INTEGER',
    access: 'EDITABLE',
    required: true,
    showWhen: { field: 'building', op: 'eq', value: 'pucca' },
  },
  {
    key: 'mobile',
    label: 'Mobile',
    source: 'NEW',
    type: 'MOBILE',
    access: 'EDITABLE',
    required: false,
  },
  {
    key: 'front',
    label: 'Front photo',
    source: 'NEW',
    type: 'PHOTO',
    access: 'EDITABLE',
    required: true,
    maxPhotos: 2,
  },
]);
const CURRENT = {
  SCHOOL: 'Govt School 1',
  LEVEL: 'Primary',
  CODE: 'X1',
  STUDENTS: 1366,
};

describe('survey form rules', () => {
  it('keeps a valid form and drops what it does not know', () => {
    const [field] = checkFields([
      {
        key: 'a',
        label: ' A ',
        source: 'NEW',
        type: 'TEXT',
        access: 'EDITABLE',
        required: false,
        extra: 1,
      },
    ]);
    expect(field).toEqual({
      key: 'a',
      label: 'A',
      source: 'NEW',
      type: 'TEXT',
      access: 'EDITABLE',
      required: false,
    });
  });

  it('refuses broken forms', () => {
    const ok = {
      key: 'a',
      label: 'A',
      source: 'NEW',
      type: 'TEXT',
      access: 'EDITABLE',
      required: false,
    };
    expect(() => checkFields([{ ...ok, key: 'Bad Key' }])).toThrow(/key/);
    expect(() => checkFields([ok, ok])).toThrow(/same key/);
    expect(() => checkFields([{ ...ok, source: 'FILE' }])).toThrow(/attribute/);
    expect(() => checkFields([{ ...ok, type: 'SELECT' }])).toThrow(/options/);
    expect(() =>
      checkFields([{ ...ok, showWhen: { field: 'nope', op: 'eq', value: 1 } }]),
    ).toThrow(/not on the form/);
    expect(() =>
      checkFields([{ ...ok, type: 'PHOTO', source: 'FILE', attribute: 'X' }]),
    ).toThrow(/new field/);
    expect(() => checkFields([{ ...ok, pattern: '(' }])).toThrow(/pattern/);
  });

  it('records old and new for every shown field, never the hidden one', () => {
    const changes = checkValues(
      FIELDS,
      CURRENT,
      { school: 'Govt School One', building: 'kutcha' },
      { front: 1 },
    );
    expect(Object.keys(changes).sort()).toEqual([
      'building',
      'level',
      'mobile',
      'school',
      'students',
    ]);
    expect(changes['school']).toMatchObject({
      property: 'SCHOOL',
      old: 'Govt School 1',
      new: 'Govt School One',
    });
    expect(changes['building']).toMatchObject({
      property: 'building',
      old: null,
      new: 'kutcha',
    });
    expect(changed(changes['school']!)).toBe(true);
    expect(changed(changes['students']!)).toBe(false);
  });

  it('refuses a change to a read-only or hidden field, but accepts its unchanged value', () => {
    expect(() =>
      checkValues(
        FIELDS,
        CURRENT,
        { level: 'Senior', building: 'kutcha' },
        { front: 1 },
      ),
    ).toThrow(/Level" cannot be changed/);
    expect(() =>
      checkValues(
        FIELDS,
        CURRENT,
        { code: 'X2', building: 'kutcha' },
        { front: 1 },
      ),
    ).toThrow(/Code" cannot be changed/);
    expect(() =>
      checkValues(
        FIELDS,
        CURRENT,
        { level: 'Primary', building: 'kutcha' },
        { front: 1 },
      ),
    ).not.toThrow();
  });

  it('checks types and ranges', () => {
    const base = { building: 'kutcha' };
    expect(() =>
      checkValues(FIELDS, CURRENT, { ...base, students: 2.5 }, { front: 1 }),
    ).toThrow(/whole number/);
    expect(() =>
      checkValues(FIELDS, CURRENT, { ...base, students: 20000 }, { front: 1 }),
    ).toThrow(/at most 10000/);
    expect(() =>
      checkValues(FIELDS, CURRENT, { building: 'brick' }, { front: 1 }),
    ).toThrow(/choices/);
    expect(() =>
      checkValues(FIELDS, CURRENT, { ...base, mobile: '12345' }, { front: 1 }),
    ).toThrow(/mobile number/);
    expect(
      checkValues(FIELDS, CURRENT, { ...base, students: '1400' }, { front: 1 })[
        'students'
      ]!.new,
    ).toBe(1400);
  });

  it('asks for a field only when it is shown', () => {
    expect(() =>
      checkValues(FIELDS, CURRENT, { building: 'pucca' }, { front: 1 }),
    ).toThrow(/Floors" is required/);
    expect(
      checkValues(FIELDS, CURRENT, { building: 'kutcha' }, { front: 1 })[
        'floors'
      ],
    ).toBeUndefined();
  });

  it('counts photos per photo field', () => {
    expect(() =>
      checkValues(FIELDS, CURRENT, { building: 'kutcha' }, {}),
    ).toThrow(/needs 1 to 2 photos/);
    expect(() =>
      checkValues(FIELDS, CURRENT, { building: 'kutcha' }, { front: 3 }),
    ).toThrow(/needs 1 to 2 photos/);
    expect(() =>
      checkValues(FIELDS, CURRENT, { building: 'kutcha' }, { school: 1 }),
    ).toThrow(/not a photo field/);
  });

  it('refuses a value for a field the form does not have', () => {
    expect(() =>
      checkValues(
        FIELDS,
        CURRENT,
        { building: 'kutcha', nope: 1 },
        { front: 1 },
      ),
    ).toThrow(/not a field/);
  });

  it('refuses a pattern that would run for ever, and still checks a good one', () => {
    const ok = {
      key: 'a',
      label: 'A',
      source: 'NEW',
      type: 'TEXT',
      access: 'EDITABLE',
      required: false,
    };
    expect(() => checkFields([{ ...ok, pattern: '^(a+)+$' }])).toThrow(
      /too slow/,
    );
    const [field] = checkFields([{ ...ok, pattern: '^[A-Z]{2}\\d{3}$' }]);
    expect(checkValues([field!], {}, { a: 'AB123' }, {}).a!.new).toBe('AB123');
    expect(() => checkValues([field!], {}, { a: 'ab123' }, {})).toThrow(
      /expected form/,
    );
  });

  it('refuses ranges and photo counts that cannot be met', () => {
    const ok = {
      key: 'a',
      label: 'A',
      source: 'NEW',
      type: 'INTEGER',
      access: 'EDITABLE',
      required: false,
    };
    expect(() => checkFields([{ ...ok, min: 10, max: 1 }])).toThrow(
      /above the highest/,
    );
    const photo = {
      key: 'p',
      label: 'P',
      source: 'NEW',
      type: 'PHOTO',
      access: 'EDITABLE',
      required: false,
    };
    expect(() =>
      checkFields([{ ...photo, minPhotos: 3, maxPhotos: 2 }]),
    ).toThrow(/photo count/);
    expect(() => checkFields([{ ...photo, minPhotos: 6 }])).toThrow(
      /photo count/,
    );
    expect(() => checkFields([{ ...photo, maxPhotos: 31 }])).toThrow(
      /photo count/,
    );
  });

  it('compares lists by their items, not by a joined text', () => {
    expect(
      changed({
        label: 'L',
        property: 'p',
        source: 'NEW',
        old: ['a,b'],
        new: ['a', 'b'],
      }),
    ).toBe(true);
    expect(
      changed({
        label: 'L',
        property: 'p',
        source: 'NEW',
        old: ['a', 'b'],
        new: ['a', 'b'],
      }),
    ).toBe(false);
    expect(
      changed({ label: 'L', property: 'p', source: 'FILE', old: '5', new: 5 }),
    ).toBe(false);
  });

  it('shows every question of the form, each reading its file column whatever the capitals', () => {
    const keys = (attributes: string[] | null) =>
      fieldsOfFile(FIELDS, attributes).map((field) => field.key);
    const columns = (attributes: string[] | null) =>
      fieldsOfFile(FIELDS, attributes).map((field) => field.attribute ?? null);
    // Every question of the form, whatever the file holds: the form built on the web is the form the app shows.
    expect(keys(['SCHOOL', 'LEVEL'])).toEqual(FIELDS.map((field) => field.key));
    expect(keys(null)).toEqual(FIELDS.map((field) => field.key));
    // A question reads the file's own column, whatever its capitals; one the file lacks keeps the form's name.
    expect(columns(['school', 'Level'])).toEqual([
      'school',
      'Level',
      'CODE',
      'STUDENTS',
      null,
      null,
      null,
      null,
    ]);
    expect(columns(['SCHOOL'])[0]).toBe('SCHOOL');
    // The form itself is not changed.
    expect(FIELDS[0]!.attribute).toBe('SCHOOL');
  });
});
