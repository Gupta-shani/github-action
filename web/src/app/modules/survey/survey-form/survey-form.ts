import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { errorMessage } from '../../../core/api-error';
import { type Key, t } from '../../../core/i18n';
import {
  type Condition,
  type FieldAccess,
  type FieldType,
  type FileAttribute,
  type FormField,
  type FormOverview,
  type FormType,
  type SurveyForm,
  SurveyService,
} from '../../../core/services/survey.service';
import { ListState } from '../../../shared/components/list-state';

export const TYPE_LABEL: Record<FieldType, string> = {
  TEXT: 'Text',
  LONG_TEXT: 'Long text',
  INTEGER: 'Whole number',
  DECIMAL: 'Number',
  DATE: 'Date',
  SELECT: 'One choice',
  MULTI_SELECT: 'Several choices',
  YES_NO: 'Yes / no',
  MOBILE: 'Mobile number',
  PHOTO: 'Photo',
  NOTE: 'Note',
};
export const ACCESS_LABEL: Record<FieldAccess, string> = {
  EDITABLE: 'Editable',
  READ_ONLY: 'Read-only',
  HIDDEN: 'Hidden',
};
const OP_LABEL: Record<Condition['op'], string> = {
  eq: 'is',
  ne: 'is not',
  empty: 'is empty',
  not_empty: 'is filled',
};

/** A field as the editor holds it: numbers and choices as the text typed in the boxes. */
interface Draft {
  id: number;
  field: FormField;
  options: string;
}

let nextId = 1;
const inRange = (value: number, min: number, max: number) =>
  Number.isInteger(value) && value >= min && value <= max;
const KEY = /^[a-z][a-z0-9_]{0,62}$/;

/** "value | English | Hindi" per line, to options. */
function parseOptions(text: string): FormField['options'] {
  return text
    .split('\n')
    .map((line) => line.split('|').map((part) => part.trim()))
    .filter(([value]) => !!value)
    .map(([value, label, labelHi]) => ({
      value: value!,
      label: label || value!,
      ...(labelHi ? { labelHi } : {}),
    }));
}
const optionsText = (field: FormField) =>
  (field.options ?? [])
    .map((o) => [o.value, o.label, o.labelHi].filter(Boolean).join(' | '))
    .join('\n');

const MAX_CHOICES = 200;
const MAX_PHOTOS = 30;
/** The most photos a photo field takes when the box is left empty (the API's default). */
const DEFAULT_MAX_PHOTOS = 5;

/** One thing to fix before the form can be saved: the box (by its id), where it is, and what to do. */
export interface Problem {
  id: string;
  /** The field's number on the screen; none for the boxes at the top of the form. */
  field?: number;
  label?: string;
  /** The name of a box at the top of the form. */
  box?: Key;
  message: Key;
}

/**
 * What is wrong with the draft, in screen order: the rules the API checks (api/src/modules/survey/form-rules.ts),
 * found while the person types and said so that someone who is not technical knows what to change.
 */
export function formProblems(form: {
  name: string;
  maxDistanceM: number;
  maxAccuracyM: number;
  fields: Draft[];
}): Problem[] {
  const problems: Problem[] = [];
  if (!form.name.trim())
    problems.push({ id: 'form-name', box: 'Form name', message: 'Enter the form name.' });
  if (!inRange(form.maxDistanceM, 5, Infinity))
    problems.push({
      id: 'form-distance',
      box: 'Distance limit (m)',
      message: 'Enter a whole number of 5 or more.',
    });
  if (!inRange(form.maxAccuracyM, 1, 500))
    problems.push({
      id: 'form-accuracy',
      box: 'GPS accuracy limit (m)',
      message: 'Enter a whole number from 1 to 500.',
    });

  const allKeys = new Set(form.fields.map((draft) => draft.field.key));
  const keys = new Set<string>();
  /** What each field reads or writes in a plot's values: two fields may not share one. */
  const properties = new Set<string>();
  form.fields.forEach(({ id, field, options }, index) => {
    const add = (box: string, message: Key) =>
      problems.push({
        id: `${box}-${id}`,
        field: index + 1,
        label: field.label.trim() || undefined,
        message,
      });
    const takesValue = field.type !== 'PHOTO' && field.type !== 'NOTE';

    if (!field.key) add('key', 'Enter a key.');
    else if (!KEY.test(field.key))
      add(
        'key',
        'Use small letters a to z, numbers and _ only, starting with a letter (for example plot_area).',
      );
    else if (keys.has(field.key))
      add('key', 'Another field already uses this key. Choose another.');
    else if (field.source === 'NEW' && takesValue && properties.has(field.key))
      add('key', 'A file attribute field already uses this name. Choose another key.');
    keys.add(field.key);

    if (!field.label.trim()) add('label', 'Enter a label.');

    if (field.source === 'FILE') {
      if (!field.attribute) add('attr', 'Choose the attribute this field reads from the files.');
      else if (takesValue && properties.has(field.attribute))
        add('attr', 'Another field already reads this attribute.');
    }
    if (takesValue) properties.add(field.source === 'FILE' ? (field.attribute ?? '') : field.key);

    if (field.type === 'SELECT' || field.type === 'MULTI_SELECT') {
      const choices = parseOptions(options) ?? [];
      const long = (text: string | undefined) => (text?.length ?? 0) > 200;
      if (choices.length === 0) add('options', 'Add at least one choice, one per line.');
      else if (choices.length > MAX_CHOICES)
        add('options', 'A field can have at most 200 choices.');
      else if (choices.some((c) => long(c.value) || long(c.label) || long(c.labelHi)))
        add('options', 'A choice is too long. Keep each part under 200 letters.');
      else if (new Set(choices.map((c) => c.value)).size !== choices.length)
        add('options', 'Two choices have the same value. Give each choice its own value.');
    }

    if ((field.min ?? -Infinity) > (field.max ?? Infinity))
      add('max', 'The largest must not be less than the smallest.');

    if (field.type === 'PHOTO') {
      const fewest = field.minPhotos ?? 0;
      const most = field.maxPhotos ?? DEFAULT_MAX_PHOTOS;
      if (fewest < 0) add('minp', 'Enter 0 or more.');
      else if (most > MAX_PHOTOS) add('maxp', 'Enter 30 or less.');
      else if (fewest > most)
        add(
          'minp',
          'The fewest photos cannot be more than the most photos (5 when that box is empty).',
        );
    }

    for (const which of ['showWhen', 'requiredWhen'] as const) {
      const rule = field[which];
      if (rule && (!allKeys.has(rule.field) || rule.field === field.key))
        add(which, 'The field this rule depends on is no longer on the form. Choose it again.');
    }
  });
  return problems;
}

/** The two forms, as the tabs name them. */
export const FORM_TYPE_LABEL: Record<FormType, Key> = {
  SCHEME: 'Scheme form',
  VILLAGE: 'Village form',
};

/**
 * The two survey forms: the scheme form (surveys of a scheme's files) and the village form (a village's own file), each
 * with its own versions. Fields read an attribute of the GIS files (matched by name) or collect something new; each is
 * editable, read-only or hidden for the surveyor. A published version never changes: edit a draft, then publish it.
 */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-survey-form',
  imports: [PageHead, ListState, DatePipe, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './survey-form.html',
})
export class SurveyFormPage {
  protected readonly t = t;
  private readonly api = inject(SurveyService);
  private readonly router = inject(Router);
  protected readonly formTypes = Object.keys(FORM_TYPE_LABEL) as FormType[];
  protected readonly formTypeLabel = FORM_TYPE_LABEL;
  /** Which form is open. The address keeps it (?type=village), so refresh, Back and a shared link come back to it. */
  protected readonly type = signal<FormType>(
    inject(ActivatedRoute).snapshot.queryParamMap.get('type') === 'village' ? 'VILLAGE' : 'SCHEME',
  );
  protected readonly typeLabel = TYPE_LABEL;
  protected readonly accessLabel = ACCESS_LABEL;
  protected readonly opLabel = OP_LABEL;
  protected readonly types = Object.keys(TYPE_LABEL) as FieldType[];
  protected readonly accesses = Object.keys(ACCESS_LABEL) as FieldAccess[];
  protected readonly ops = Object.keys(OP_LABEL) as Condition['op'][];
  protected readonly overview = signal<FormOverview | null>(null);
  protected readonly attributes = signal<FileAttribute[]>([]);
  /** The files' attributes are the same for both forms: read once. */
  private attributesRead = false;
  protected readonly error = signal('');
  protected readonly saved = signal('');
  protected readonly busy = signal(false);
  protected readonly editing = signal(false);
  protected readonly name = signal('');
  protected readonly nameHi = signal('');
  protected readonly maxDistanceM = signal(100);
  protected readonly maxAccuracyM = signal(30);
  protected readonly fields = signal<Draft[]>([]);
  /** What to fix, found as the person types. A box shows its own once the person leaves it; Save or Publish shows them all. */
  protected readonly problems = computed(() =>
    formProblems({
      name: this.name(),
      maxDistanceM: this.maxDistanceM(),
      maxAccuracyM: this.maxAccuracyM(),
      fields: this.fields(),
    }),
  );
  private readonly problemAt = computed(() => {
    const at = new Map<string, Key>();
    for (const problem of this.problems())
      if (!at.has(problem.id)) at.set(problem.id, problem.message);
    return at;
  });
  /** Save or Publish was pressed: every problem shows, and the list of them at the top. */
  protected readonly checked = signal(false);
  private readonly touched = signal<ReadonlySet<string>>(new Set());
  /** The form as last loaded or saved: the other form opens only when nothing typed since would be lost. */
  private readonly loaded = signal('');
  private readonly current = computed(() =>
    JSON.stringify([
      this.name(),
      this.nameHi(),
      this.maxDistanceM(),
      this.maxAccuracyM(),
      this.fieldsToSave(),
    ]),
  );
  protected readonly unsaved = computed(() => this.editing() && this.current() !== this.loaded());
  protected readonly keys = computed(() =>
    this.fields()
      .map((draft) => draft.field.key)
      .filter((key) => KEY.test(key)),
  );

  constructor() {
    void this.load();
  }

  private async load(): Promise<void> {
    const type = this.type();
    try {
      const overview = await this.api.formOverview(type);
      if (type !== this.type()) return; // the other form was opened meanwhile
      if (overview.canEdit && !this.attributesRead) {
        this.attributes.set(await this.api.formAttributes());
        this.attributesRead = true;
      }
      if (type !== this.type()) return;
      this.overview.set(overview);
      if (overview.canEdit) {
        this.take(overview.draft ?? overview.published);
        this.editing.set(!!overview.draft);
      }
    } catch (error) {
      if (type === this.type())
        this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }

  /** Opens the scheme or the village form; changes not saved yet must be saved or discarded first. */
  protected showType(type: FormType): void {
    if (type === this.type() || this.busy()) return;
    this.saved.set('');
    if (this.unsaved()) {
      this.error.set(t('Save or discard the changes to this form before opening the other form.'));
      this.showAlert();
      return;
    }
    this.error.set('');
    this.type.set(type);
    this.overview.set(null);
    this.editing.set(false);
    this.take(null);
    void this.router.navigate([], {
      queryParams: { type: type === 'VILLAGE' ? 'village' : null },
      replaceUrl: true,
    });
    void this.load();
  }

  private take(form: SurveyForm | null): void {
    this.checked.set(false);
    this.touched.set(new Set());
    this.name.set(form?.name ?? 'Plot survey');
    this.nameHi.set(form?.nameHi ?? '');
    this.maxDistanceM.set(form?.maxDistanceM ?? 100);
    this.maxAccuracyM.set(form?.maxAccuracyM ?? 30);
    this.fields.set(
      (form?.fields ?? []).map((field) => ({
        id: nextId++,
        field: { ...field },
        options: optionsText(field),
      })),
    );
    this.loaded.set(this.current());
  }

  protected startDraft(): void {
    this.saved.set('');
    this.editing.set(true);
  }

  /**
   * A new field gets a key no version of the form ever had: answers are kept on the plots under the key, so a key
   * reused after a delete would show the old question's answers under the new one. Hence time and a random part, not
   * the first free field_n.
   */
  protected add(): void {
    const taken = new Set(this.fields().map((draft) => draft.field.key));
    let key: string;
    do key = `field_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    while (taken.has(key));
    this.fields.update((list) => [
      ...list,
      {
        id: nextId++,
        options: '',
        field: {
          key,
          label: '',
          source: 'NEW',
          type: 'TEXT',
          access: 'EDITABLE',
          required: false,
        },
      },
    ]);
  }

  protected remove(id: number): void {
    this.fields.update((list) => list.filter((draft) => draft.id !== id));
  }

  protected move(id: number, step: -1 | 1): void {
    this.fields.update((list) => {
      const index = list.findIndex((draft) => draft.id === id);
      const to = index + step;
      if (index < 0 || to < 0 || to >= list.length) return list;
      const next = [...list];
      [next[index], next[to]] = [next[to]!, next[index]!];
      return next;
    });
  }

  /** Changes one setting of a field; switching the source or type clears what no longer applies. */
  protected set(id: number, change: Partial<FormField> & { options?: never }): void {
    this.fields.update((list) =>
      list.map((draft) => {
        if (draft.id !== id) return draft;
        const field: FormField = { ...draft.field, ...change };
        if (field.source === 'NEW') delete field.attribute;
        if (field.type === 'PHOTO') {
          field.source = 'NEW';
          delete field.attribute;
        }
        if (field.type === 'NOTE') {
          field.access = 'READ_ONLY';
          field.required = false;
        }
        return { ...draft, field };
      }),
    );
  }

  protected setOptions(id: number, text: string): void {
    this.fields.update((list) =>
      list.map((draft) => (draft.id === id ? { ...draft, options: text } : draft)),
    );
  }

  protected setNumber(
    id: number,
    name: 'min' | 'max' | 'maxLength' | 'minPhotos' | 'maxPhotos',
    text: string,
  ): void {
    const value = text.trim() === '' ? undefined : Number(text);
    this.set(id, { [name]: value !== undefined && Number.isFinite(value) ? value : undefined });
  }

  /** Edits a field's "show only when" or "required only when" rule; choosing no field removes the rule. */
  protected setRule(
    id: number,
    which: 'showWhen' | 'requiredWhen',
    part: 'field' | 'op' | 'value',
    value: string,
  ): void {
    const draft = this.fields().find((d) => d.id === id);
    if (!draft) return;
    const rule: Condition = { field: '', op: 'eq', ...draft.field[which], [part]: value };
    this.set(id, { [which]: rule.field ? rule : undefined });
  }

  /** A rule as a person reads it: "construction is not vacant". */
  protected ruleText(rule: Condition): string {
    return `${rule.field} ${t.any(OP_LABEL[rule.op])}${rule.op === 'eq' || rule.op === 'ne' ? ` ${rule.value ?? ''}` : ''}`;
  }

  private fieldsToSave(): FormField[] {
    return this.fields().map(({ field, options }) => {
      const out: FormField = { ...field };
      if (field.type === 'SELECT' || field.type === 'MULTI_SELECT')
        out.options = parseOptions(options);
      else delete out.options;
      for (const key of Object.keys(out) as (keyof FormField)[]) {
        if (out[key] === undefined || out[key] === '') delete out[key];
      }
      return out;
    });
  }

  protected async save(publish = false): Promise<void> {
    if (this.busy()) return;
    this.error.set('');
    this.saved.set('');
    if (this.problems().length > 0) {
      this.checked.set(true);
      this.showAlert();
      return;
    }
    this.busy.set(true);
    try {
      const type = this.type();
      await this.api.saveDraft(type, {
        name: this.name().trim(),
        nameHi: this.nameHi().trim() || undefined,
        fields: this.fieldsToSave(),
        maxDistanceM: this.maxDistanceM(),
        maxAccuracyM: this.maxAccuracyM(),
      });
      this.loaded.set(this.current());
      const form = publish ? await this.api.publishDraft(type) : null;
      this.saved.set(
        form
          ? t(
              '{0} version {1} is published. The app uses it from now on.',
              t(FORM_TYPE_LABEL[type]),
              form.version,
            )
          : t('Draft saved.'),
      );
      if (form) this.editing.set(false);
      const overview = await this.api.formOverview(type);
      this.overview.set(overview);
      if (form) this.take(overview.published);
    } catch (error) {
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
      this.showAlert();
    } finally {
      this.busy.set(false);
    }
  }

  /** The message under a box: shown once the person has left the box, or pressed Save or Publish. */
  protected problem(id: string): Key | undefined {
    return this.checked() || this.touched().has(id) ? this.problemAt().get(id) : undefined;
  }

  /** Leaving a text box shows what is wrong with it. Dropdowns wait for Save: their list takes the focus while open. */
  protected touch(event: FocusEvent): void {
    const box = event.target;
    if (!(box instanceof HTMLInputElement || box instanceof HTMLTextAreaElement) || !box.id) return;
    if (!this.touched().has(box.id)) this.touched.update((ids) => new Set(ids).add(box.id));
  }

  /** From the list at the top to the box itself. */
  protected goTo(id: string): void {
    document.getElementById(id)?.focus();
  }

  /** Save and Publish sit at the bottom of a long form: the message at the top is brought into view. */
  private showAlert(): void {
    setTimeout(() => document.getElementById('form-alert')?.focus());
  }

  protected async discard(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const type = this.type();
      if (this.overview()?.draft) await this.api.discardDraft(type);
      const overview = await this.api.formOverview(type);
      this.overview.set(overview);
      this.take(overview.published);
      this.editing.set(false);
      this.saved.set(t('Draft discarded.'));
    } catch (error) {
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    } finally {
      this.busy.set(false);
    }
  }

  protected num(value: number | undefined): string {
    return value === undefined ? '' : String(value);
  }
}
