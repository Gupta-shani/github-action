import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import { lang, t } from '../../../../core/i18n';
import type { Condition, FormField, Value } from '../../../../core/services/survey.service';

/** A "show when" / "required when" rule over the answers, as the API reads it. */
export function holds(condition: Condition | undefined, values: Record<string, Value>): boolean {
  if (!condition) return true;
  const value = values[condition.field];
  const empty = isEmpty(value);
  switch (condition.op) {
    case 'empty':
      return empty;
    case 'not_empty':
      return !empty;
    case 'eq':
      return String(value ?? '') === String(condition.value ?? '');
    case 'ne':
      return String(value ?? '') !== String(condition.value ?? '');
  }
}

const isEmpty = (value: Value | undefined): boolean =>
  value === null ||
  value === undefined ||
  value === '' ||
  (Array.isArray(value) && value.length === 0);

/** Must this question be answered (shown, editable, and required now)? */
export function isRequired(field: FormField, values: Record<string, Value>): boolean {
  return (
    field.access === 'EDITABLE' &&
    holds(field.showWhen, values) &&
    (field.required || (!!field.requiredWhen && holds(field.requiredWhen, values)))
  );
}

/** What is wrong with one answer, in the API's own rules (required, number, limits, length, pattern, mobile); '' when fine. */
export function answerProblem(field: FormField, values: Record<string, Value>): string {
  const value = values[field.key];
  if (field.access !== 'EDITABLE' || !holds(field.showWhen, values)) return '';
  if (isEmpty(value)) return isRequired(field, values) ? t('This answer is required.') : '';
  const text = String(value).trim();
  switch (field.type) {
    case 'INTEGER':
    case 'DECIMAL': {
      const number = Number(text);
      if (!Number.isFinite(number)) return t('Enter a number.');
      if (field.type === 'INTEGER' && !Number.isInteger(number)) return t('Enter a whole number.');
      if (field.min !== undefined && number < field.min)
        return t('Must be at least {0}.', field.min);
      if (field.max !== undefined && number > field.max)
        return t('Must be at most {0}.', field.max);
      return '';
    }
    case 'TEXT':
    case 'LONG_TEXT': {
      const max = field.maxLength ?? (field.type === 'TEXT' ? 200 : 2000);
      if (text.length > max) return t('At most {0} characters.', max);
      if (field.pattern && !matches(field.pattern, text)) return t('Not in the expected form.');
      return '';
    }
    case 'MOBILE':
      return /^[6-9]\d{9}$/.test(text)
        ? ''
        : t('Enter a 10-digit mobile number starting with 6 to 9.');
    default:
      return '';
  }
}

/** The form's pattern, as the API runs it; a pattern the browser cannot read is left to the API. */
function matches(pattern: string, value: string): boolean {
  try {
    return new RegExp(pattern).test(value);
  } catch {
    return true;
  }
}

/** True when an answer of the part would be refused by the API (missing or breaking a rule). */
export function hasAnswerProblem(fields: FormField[], values: Record<string, Value>): boolean {
  return fields.some((field) => answerProblem(field, values) !== '');
}

const INPUT_TYPE: Partial<Record<FormField['type'], string>> = {
  INTEGER: 'number',
  DECIMAL: 'number',
  DATE: 'date',
  MOBILE: 'tel',
};

/**
 * The survey form's questions for one part of a divided plot, filled with the plot's answers to start with. Read-only
 * questions are shown, not changed; the API checks every answer as it does the app's.
 */
@Component({
  selector: 'app-part-fields',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (field of shown(); track field.key) {
      @let value = values()[field.key] ?? null;
      @let id = idPrefix() + field.key;
      @let readOnly = field.access !== 'EDITABLE';
      @if (field.type === 'MULTI_SELECT') {
        <fieldset class="flex min-w-0 flex-col gap-1" [disabled]="readOnly">
          <legend class="font-medium">{{ label(field) }}{{ required(field) ? ' *' : '' }}</legend>
          @for (option of field.options ?? []; track option.value) {
            <label class="flex items-center gap-2">
              <input
                type="checkbox"
                class="accent-accent"
                [checked]="picked(value).includes(option.value)"
                (change)="toggle(field, option.value)"
              />
              {{ optionLabel(option) }}
            </label>
          }
        </fieldset>
      } @else {
        <label class="flex flex-col gap-1" [for]="id">
          <span class="font-medium">{{ label(field) }}{{ required(field) ? ' *' : '' }}</span>
          @switch (field.type) {
            @case ('SELECT') {
              <select
                [id]="id"
                [disabled]="readOnly"
                [attr.aria-invalid]="!!problems()[field.key]"
                [attr.aria-describedby]="problems()[field.key] ? id + '-problem' : null"
                (change)="set(field, $any($event.target).value)"
              >
                <option value="" [selected]="value === null">{{ t('Not chosen') }}</option>
                @for (option of field.options ?? []; track option.value) {
                  <option [value]="option.value" [selected]="value === option.value">
                    {{ optionLabel(option) }}
                  </option>
                }
              </select>
            }
            @case ('YES_NO') {
              <select
                [id]="id"
                [disabled]="readOnly"
                [attr.aria-invalid]="!!problems()[field.key]"
                [attr.aria-describedby]="problems()[field.key] ? id + '-problem' : null"
                (change)="setYesNo(field, $any($event.target).value)"
              >
                <option value="" [selected]="value === null">{{ t('Not chosen') }}</option>
                <option value="yes" [selected]="value === true">{{ t('Yes') }}</option>
                <option value="no" [selected]="value === false">{{ t('No') }}</option>
              </select>
            }
            @case ('LONG_TEXT') {
              <textarea
                [id]="id"
                class="text-input min-h-16"
                rows="2"
                [disabled]="readOnly"
                [attr.aria-invalid]="!!problems()[field.key]"
                [attr.aria-describedby]="problems()[field.key] ? id + '-problem' : null"
                [attr.maxlength]="field.maxLength ?? null"
                [value]="text(value)"
                (input)="set(field, $any($event.target).value)"
              ></textarea>
            }
            @default {
              <input
                [id]="id"
                class="text-input"
                [type]="inputType(field)"
                [disabled]="readOnly"
                [attr.aria-invalid]="!!problems()[field.key]"
                [attr.aria-describedby]="problems()[field.key] ? id + '-problem' : null"
                [attr.maxlength]="field.maxLength ?? null"
                [attr.min]="field.min ?? null"
                [attr.max]="field.max ?? null"
                [attr.step]="field.type === 'INTEGER' ? 1 : field.type === 'DECIMAL' ? 'any' : null"
                [attr.pattern]="field.pattern ?? null"
                [value]="text(value)"
                (input)="set(field, $any($event.target).value)"
              />
            }
          }
          @if (problems()[field.key]; as problem) {
            <span [id]="id + '-problem'" class="text-xs text-danger">{{ problem }}</span>
          }
        </label>
      }
    }
  `,
})
export class PartFields {
  protected readonly t = t;
  readonly fields = input.required<FormField[]>();
  readonly values = model.required<Record<string, Value>>();
  /** Makes the ids of this part's inputs unique on the page. */
  readonly idPrefix = input.required<string>();

  protected readonly shown = computed(() => {
    const values = this.values();
    return this.fields().filter((field) => holds(field.showWhen, values));
  });

  /** Each answer's problem, shown under its box before Save (the API would refuse it). */
  protected readonly problems = computed(() => {
    const values = this.values();
    return Object.fromEntries(
      this.fields().map((field) => [field.key, answerProblem(field, values)]),
    );
  });

  protected label(field: FormField): string {
    return (lang() === 'hi' && field.labelHi) || field.label;
  }

  protected optionLabel(option: { label: string; labelHi?: string }): string {
    return (lang() === 'hi' && option.labelHi) || option.label;
  }

  protected required(field: FormField): boolean {
    return isRequired(field, this.values());
  }

  protected inputType(field: FormField): string {
    return INPUT_TYPE[field.type] ?? 'text';
  }

  protected text(value: Value): string {
    return value === null ? '' : String(value);
  }

  protected picked(value: Value): string[] {
    return Array.isArray(value) ? value : [];
  }

  protected set(field: FormField, value: Value): void {
    this.values.update((values) => ({ ...values, [field.key]: value === '' ? null : value }));
  }

  protected setYesNo(field: FormField, choice: string): void {
    this.set(field, choice === '' ? null : choice === 'yes');
  }

  protected toggle(field: FormField, option: string): void {
    const picked = this.picked(this.values()[field.key] ?? null);
    this.set(
      field,
      picked.includes(option) ? picked.filter((one) => one !== option) : [...picked, option],
    );
  }
}
