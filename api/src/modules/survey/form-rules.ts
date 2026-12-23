import { createContext, Script } from 'node:vm';
import { BadRequestException } from '@nestjs/common';

/** The kinds of field a form may hold. PHOTO takes photos uploaded on their own; NOTE is text shown to the surveyor. */
export const FIELD_TYPES = [
  'TEXT',
  'LONG_TEXT',
  'INTEGER',
  'DECIMAL',
  'DATE',
  'SELECT',
  'MULTI_SELECT',
  'YES_NO',
  'MOBILE',
  'PHOTO',
  'NOTE',
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export const ACCESS = ['EDITABLE', 'READ_ONLY', 'HIDDEN'] as const;
export type Access = (typeof ACCESS)[number];

export interface Condition {
  field: string;
  op: 'eq' | 'ne' | 'empty' | 'not_empty';
  value?: string | number | boolean;
}

/** One field of the survey form, as stored in survey.forms.fields. */
export interface FormField {
  key: string;
  label: string;
  labelHi?: string;
  help?: string;
  helpHi?: string;
  /** FILE: an attribute of the GIS files, matched by name in each file. NEW: a value only the survey collects. */
  source: 'FILE' | 'NEW';
  /** The attribute name in the files (FILE). A NEW field is stored under its key. */
  attribute?: string;
  type: FieldType;
  access: Access;
  required: boolean;
  section?: string;
  options?: { value: string; label: string; labelHi?: string }[];
  min?: number;
  max?: number;
  maxLength?: number;
  pattern?: string;
  minPhotos?: number;
  maxPhotos?: number;
  showWhen?: Condition;
  requiredWhen?: Condition;
}

export type Value = string | number | boolean | string[] | null;

const KEY = /^[a-z][a-z0-9_]{0,62}$/;
const MAX_FIELDS = 150;
const DEFAULT_MAX_PHOTOS = 5;
const MAX_PHOTOS = 30;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MOBILE = /^[6-9]\d{9}$/;

const refuse = (message: string): never => {
  throw new BadRequestException(message);
};

const PATTERN_MS = 50;
/** A long almost-match: it makes a catastrophic pattern such as (a+)+$ run for ever. */
const SLOW_PROBE = `${'a'.repeat(40)}!`;
const patternContext = createContext({ pattern: '', value: '' });
const patternTest = new Script('new RegExp(pattern).test(value)');

/** Runs a form's pattern on a value with a time limit: a pattern that backtracks without end cannot freeze the server. */
export function patternMatches(pattern: string, value: string): boolean {
  Object.assign(patternContext, { pattern, value });
  try {
    return patternTest.runInContext(patternContext, {
      timeout: PATTERN_MS,
    }) as boolean;
  } catch {
    return refuse(
      'The pattern of this field is too slow to check: ask for a simpler one',
    );
  }
}
const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const optionalText = (value: unknown, max: number) =>
  value === undefined || (typeof value === 'string' && value.length <= max);
const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/** The property a field reads and writes in a plot's values. */
export const propertyOf = (field: FormField): string =>
  field.source === 'FILE' ? field.attribute! : field.key;

/**
 * The form as a plot of one file shows it: every field of the published form, so the form built on the web is the form
 * the app shows, for scheme and village plots alike. A FILE field reads and saves the file's own column of that name,
 * matched regardless of capitals (Plot_No finds PLOT_NO); a file without such a column starts the field empty and keeps
 * its answer under the form's name. `attributes` null: no file behind the layer (surveyor-added plots).
 */
export const fieldsOfFile = (
  fields: FormField[],
  attributes: string[] | null,
): FormField[] =>
  attributes
    ? fields.map((field) => {
        if (field.source !== 'FILE' || attributes.includes(field.attribute!))
          return field;
        const own = attributes.find(
          (name) => name.toLowerCase() === field.attribute!.toLowerCase(),
        );
        return own ? { ...field, attribute: own } : field;
      })
    : fields;

/** Checks a form definition from the form builder and returns it in its stored shape (unknown keys dropped). */
export function checkFields(input: unknown): FormField[] {
  if (!Array.isArray(input) || input.length > MAX_FIELDS) {
    refuse(`A form holds a list of at most ${MAX_FIELDS} fields`);
  }
  const fields = (input as Record<string, unknown>[]).map(
    (raw, index): FormField => {
      const where = `Field ${index + 1}`;
      if (typeof raw !== 'object' || raw === null)
        refuse(`${where} is not a field`);
      const {
        key,
        label,
        labelHi,
        help,
        helpHi,
        source,
        attribute,
        type,
        access,
        required,
        section,
        options,
      } = raw;
      if (typeof key !== 'string' || !KEY.test(key))
        refuse(
          `${where}: the key uses a-z, 0-9 and _ and starts with a letter`,
        );
      if (!text(label, 200)) refuse(`${where}: give a label`);
      if (
        !optionalText(labelHi, 200) ||
        !optionalText(help, 500) ||
        !optionalText(helpHi, 500) ||
        !optionalText(section, 100)
      ) {
        refuse(`${where}: a label, help text or section is too long`);
      }
      if (source !== 'FILE' && source !== 'NEW')
        refuse(`${where}: the source is FILE or NEW`);
      if (source === 'FILE' && !text(attribute, 200))
        refuse(`${where}: name the file attribute it reads`);
      if (!FIELD_TYPES.includes(type as FieldType))
        refuse(`${where}: unknown type`);
      if (!ACCESS.includes(access as Access))
        refuse(`${where}: access is EDITABLE, READ_ONLY or HIDDEN`);
      if (typeof required !== 'boolean')
        refuse(`${where}: say whether it is required`);
      const field: FormField = {
        key: key as string,
        label: (label as string).trim(),
        source: source as FormField['source'],
        type: type as FieldType,
        access: access as Access,
        required: required as boolean,
      };
      if (labelHi) field.labelHi = labelHi as string;
      if (help) field.help = help as string;
      if (helpHi) field.helpHi = helpHi as string;
      if (section) field.section = section as string;
      if (source === 'FILE') field.attribute = (attribute as string).trim();
      if (field.type === 'SELECT' || field.type === 'MULTI_SELECT') {
        if (
          !Array.isArray(options) ||
          options.length === 0 ||
          options.length > 200
        )
          refuse(`${where}: give 1 to 200 options`);
        field.options = (options as Record<string, unknown>[]).map((option) => {
          if (
            !text(option?.value, 200) ||
            !text(option?.label, 200) ||
            !optionalText(option?.labelHi, 200)
          ) {
            refuse(`${where}: every option needs a value and a label`);
          }
          return {
            value: option.value as string,
            label: option.label as string,
            ...(option.labelHi ? { labelHi: option.labelHi as string } : {}),
          };
        });
        if (
          new Set(field.options.map((option) => option.value)).size !==
          field.options.length
        )
          refuse(`${where}: option values repeat`);
      }
      for (const name of [
        'min',
        'max',
        'maxLength',
        'minPhotos',
        'maxPhotos',
      ] as const) {
        if (raw[name] !== undefined && raw[name] !== null) {
          if (!finite(raw[name])) refuse(`${where}: ${name} is a number`);
          field[name] = raw[name] as number;
        }
      }
      const [min, max] = [field.min ?? -Infinity, field.max ?? Infinity];
      const [minPhotos, maxPhotos] = [
        field.minPhotos ?? 0,
        field.maxPhotos ?? DEFAULT_MAX_PHOTOS,
      ];
      if (min > max) refuse(`${where}: the lowest value is above the highest`);
      if (minPhotos < 0 || maxPhotos > MAX_PHOTOS || minPhotos > maxPhotos)
        refuse(
          `${where}: the photo count must be from 0 to ${MAX_PHOTOS}, lowest not above highest`,
        );
      if (
        field.maxLength !== undefined &&
        (!Number.isInteger(field.maxLength) || field.maxLength < 1)
      )
        refuse(`${where}: the longest text is a whole number of 1 or more`);
      if (
        raw.pattern !== undefined &&
        raw.pattern !== null &&
        raw.pattern !== ''
      ) {
        if (typeof raw.pattern !== 'string' || raw.pattern.length > 200)
          refuse(`${where}: the pattern is too long`);
        try {
          new RegExp(raw.pattern as string);
        } catch {
          refuse(`${where}: the pattern is not a valid rule`);
        }
        // A pattern that backtracks without end on a long wrong value is refused here, not found out on a surveyor's phone.
        try {
          patternMatches(raw.pattern as string, SLOW_PROBE);
        } catch {
          refuse(`${where}: the pattern is too slow to check`);
        }
        field.pattern = raw.pattern as string;
      }
      for (const name of ['showWhen', 'requiredWhen'] as const) {
        const condition = raw[name] as Condition | undefined | null;
        if (condition) {
          if (
            typeof condition.field !== 'string' ||
            !['eq', 'ne', 'empty', 'not_empty'].includes(condition.op)
          ) {
            refuse(
              `${where}: the "${name === 'showWhen' ? 'show when' : 'required when'}" rule is not complete`,
            );
          }
          field[name] = {
            field: condition.field,
            op: condition.op,
            ...(condition.value !== undefined
              ? { value: condition.value }
              : {}),
          };
        }
      }
      if (
        field.type === 'NOTE' &&
        (field.access !== 'READ_ONLY' || field.required)
      )
        refuse(`${where}: a note is read-only and never required`);
      if (field.type === 'PHOTO' && field.source !== 'NEW')
        refuse(`${where}: a photo field is a new field`);
      return field;
    },
  );
  const keys = fields.map((field) => field.key);
  if (new Set(keys).size !== keys.length)
    refuse('Two fields have the same key');
  const properties = fields
    .filter((field) => field.type !== 'PHOTO' && field.type !== 'NOTE')
    .map(propertyOf);
  if (new Set(properties).size !== properties.length)
    refuse('Two fields read the same attribute');
  for (const field of fields) {
    for (const condition of [field.showWhen, field.requiredWhen]) {
      if (
        condition &&
        (!keys.includes(condition.field) || condition.field === field.key)
      ) {
        refuse(
          `"${field.label}": its rule names a field that is not on the form`,
        );
      }
    }
  }
  return fields;
}

const empty = (value: unknown) =>
  value === null ||
  value === undefined ||
  value === '' ||
  (Array.isArray(value) && value.length === 0);

function holds(
  condition: Condition | undefined,
  values: Record<string, Value>,
): boolean {
  if (!condition) return true;
  const value = values[condition.field];
  switch (condition.op) {
    case 'empty':
      return empty(value);
    case 'not_empty':
      return !empty(value);
    case 'eq':
      return String(value ?? '') === String(condition.value ?? '');
    case 'ne':
      return String(value ?? '') !== String(condition.value ?? '');
  }
}

/** A value as the form wants it, or a refusal naming the field. */
function normalize(field: FormField, raw: unknown): Value {
  if (empty(raw)) return null;
  const bad = (why: string) => refuse(`"${field.label}" ${why}`);
  switch (field.type) {
    case 'TEXT':
    case 'LONG_TEXT': {
      if (typeof raw !== 'string') bad('must be text');
      const value = (raw as string).trim();
      const max = field.maxLength ?? (field.type === 'TEXT' ? 200 : 2000);
      if (value.length > max) bad(`is longer than ${max} characters`);
      if (field.pattern && !patternMatches(field.pattern, value))
        bad('is not in the expected form');
      return value;
    }
    case 'INTEGER':
    case 'DECIMAL': {
      const value = typeof raw === 'string' ? Number(raw) : raw;
      if (
        !finite(value) ||
        (field.type === 'INTEGER' && !Number.isInteger(value))
      )
        bad(
          `must be ${field.type === 'INTEGER' ? 'a whole number' : 'a number'}`,
        );
      if (field.min !== undefined && (value as number) < field.min)
        bad(`must be at least ${field.min}`);
      if (field.max !== undefined && (value as number) > field.max)
        bad(`must be at most ${field.max}`);
      return value as number;
    }
    case 'DATE':
      if (
        typeof raw !== 'string' ||
        !DATE.test(raw) ||
        Number.isNaN(Date.parse(raw))
      )
        bad('must be a date (YYYY-MM-DD)');
      return raw as string;
    case 'SELECT':
      if (
        typeof raw !== 'string' ||
        !field.options!.some((option) => option.value === raw)
      )
        bad('must be one of its choices');
      return raw as string;
    case 'MULTI_SELECT':
      if (
        !Array.isArray(raw) ||
        raw.some(
          (item) =>
            typeof item !== 'string' ||
            !field.options!.some((option) => option.value === item),
        )
      ) {
        bad('must be some of its choices');
      }
      return [...new Set(raw as string[])];
    case 'YES_NO':
      if (typeof raw !== 'boolean') bad('must be yes or no');
      return raw as boolean;
    case 'MOBILE':
      if (typeof raw !== 'string' || !MOBILE.test(raw))
        bad('must be a 10-digit mobile number starting with 6 to 9');
      return raw as string;
    default:
      return bad('takes no value');
  }
}

export interface Change {
  label: string;
  property: string;
  source: 'FILE' | 'NEW';
  old: Value;
  new: Value;
}

/**
 * Checks what a surveyor sent against the form version they filled: only editable fields may differ from the plot's current
 * values, every value has the field's type, and required fields (when shown) are filled. Returns every shown field with its
 * old and new value. Photo counts per photo field are checked against `photoCounts`.
 */
export function checkValues(
  fields: FormField[],
  current: Record<string, unknown>,
  sent: Record<string, unknown>,
  photoCounts: Record<string, number>,
): Record<string, Change> {
  const byKey = new Map(fields.map((field) => [field.key, field]));
  for (const key of Object.keys(sent)) {
    const field = byKey.get(key);
    if (!field || field.type === 'PHOTO' || field.type === 'NOTE')
      refuse(`"${key}" is not a field of this form`);
  }
  for (const key of Object.keys(photoCounts)) {
    if (byKey.get(key)?.type !== 'PHOTO')
      refuse(`"${key}" is not a photo field of this form`);
  }
  // First every value, so "show when" rules read the answers as sent.
  const merged: Record<string, Value> = {};
  for (const field of fields) {
    if (field.type === 'PHOTO' || field.type === 'NOTE') continue;
    const old = (current[propertyOf(field)] ?? null) as Value;
    if (field.access !== 'EDITABLE') {
      if (
        key(sent, field) &&
        String(normalizeLoose(sent[field.key])) !== String(normalizeLoose(old))
      ) {
        refuse(`"${field.label}" cannot be changed`);
      }
      merged[field.key] = old;
    } else {
      merged[field.key] = key(sent, field)
        ? normalize(field, sent[field.key])
        : old;
    }
  }
  const changes: Record<string, Change> = {};
  for (const field of fields) {
    if (field.type === 'NOTE') continue;
    const shown = field.access !== 'HIDDEN' && holds(field.showWhen, merged);
    const required =
      shown &&
      field.access === 'EDITABLE' &&
      (field.required ||
        (field.requiredWhen ? holds(field.requiredWhen, merged) : false));
    if (field.type === 'PHOTO') {
      const count = photoCounts[field.key] ?? 0;
      const min = field.minPhotos ?? (required ? 1 : 0);
      const max = field.maxPhotos ?? DEFAULT_MAX_PHOTOS;
      if (shown && (count < min || count > max))
        refuse(
          `"${field.label}" needs ${min === max ? min : `${min} to ${max}`} photo${max === 1 ? '' : 's'}`,
        );
      if (!shown && count > 0)
        refuse(`"${field.label}" is not shown, so it takes no photo`);
      continue;
    }
    if (required && empty(merged[field.key]))
      refuse(`"${field.label}" is required`);
    if (!shown) continue;
    changes[field.key] = {
      label: field.label,
      property: propertyOf(field),
      source: field.source,
      old: (current[propertyOf(field)] ?? null) as Value,
      new: merged[field.key] ?? null,
    };
  }
  return changes;
}

const key = (sent: Record<string, unknown>, field: FormField) =>
  Object.prototype.hasOwnProperty.call(sent, field.key);
const normalizeLoose = (value: unknown) =>
  empty(value) ? '' : Array.isArray(value) ? JSON.stringify(value) : value;

/** Did the value change? (Numbers from a file and from the app compare by value.) */
export const changed = (change: Change) =>
  String(normalizeLoose(change.old)) !== String(normalizeLoose(change.new));
