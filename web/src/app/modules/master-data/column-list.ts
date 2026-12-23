import type { AbstractControl, ValidationErrors } from '@angular/forms';

const COLUMN = /^[a-z_][a-z0-9_]*$/;

/** Column names as a person types them: separated by commas or spaces. */
export const columns = (text: string): string[] => text.split(/[\s,]+/).filter(Boolean);

/** A field that holds column names: every one must be a name a database column can have. */
export const columnList = (control: AbstractControl<string>): ValidationErrors | null =>
  columns(control.value).every((name) => COLUMN.test(name)) ? null : { columns: true };
