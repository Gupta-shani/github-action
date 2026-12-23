import { Directive, type ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import type { FormGroup } from '@angular/forms';
import { errorMessage } from '../../core/api-error';
import { AuthService } from '../../core/services/auth.service';
import { t } from '../../core/i18n';
import type { Page, ServerPaging } from '../../shared/paging';

const SESSION_ENDED = 'Your session has ended. Sign in again.';

/**
 * What the master data screens share: a list, a dialog with the form to add or change a row, and a dialog that asks
 * before a row is deleted. The template names the two dialogs #formDialog and #deleteDialog.
 */
@Directive()
export abstract class CrudPage<Row> {
  protected readonly t = t;
  protected readonly auth = inject(AuthService);
  private readonly formDialog = viewChild.required<ElementRef<HTMLDialogElement>>('formDialog');
  private readonly deleteDialog = viewChild.required<ElementRef<HTMLDialogElement>>('deleteDialog');

  /** The resource of the screen: its permissions decide what the screen offers. */
  protected abstract readonly resource: string;
  protected readonly canCreate = computed(() => this.auth.can(`${this.resource}.CREATE`));
  protected readonly canUpdate = computed(() => this.auth.can(`${this.resource}.UPDATE`));
  protected readonly canDelete = computed(() => this.auth.can(`${this.resource}.DELETE`));
  /** Null until there is a list to show. */
  protected readonly rows = signal<Row[] | null>(null);
  /** The row being changed, 'new' for the form of a new one, or null when the form is closed. */
  protected readonly editing = signal<Row | 'new' | null>(null);
  protected readonly deleting = signal<Row | null>(null);
  protected readonly error = signal('');
  protected readonly dialogError = signal('');
  protected readonly busy = signal(false);
  /** For a list paged on the server: its pages. `fetch` then answers with one page and the count. */
  protected readonly paging: ServerPaging | null = null;
  private loads = 0;

  protected abstract readonly form: FormGroup;
  protected abstract fetch(): Promise<Row[] | Page<Row> | null>;
  /** Puts the row into the form; the code of an existing row cannot be changed. */
  protected abstract fill(row: Row | 'new'): void;
  protected abstract store(row: Row | 'new'): Promise<unknown>;
  protected abstract erase(row: Row): Promise<unknown>;

  protected open(row: Row | 'new'): void {
    this.form.reset();
    this.fill(row);
    this.dialogError.set('');
    this.editing.set(row);
    this.formDialog().nativeElement.showModal();
  }

  protected askDelete(row: Row): void {
    this.dialogError.set('');
    this.deleting.set(row);
    this.deleteDialog().nativeElement.showModal();
  }

  protected close(): void {
    this.formDialog().nativeElement.close();
    this.deleteDialog().nativeElement.close();
  }

  protected save(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return Promise.resolve();
    }
    return this.perform(this.editing(), (row) => this.store(row));
  }

  protected remove(): Promise<void> {
    return this.perform(this.deleting(), (row) => this.erase(row));
  }

  /** Only the answer to the latest load is shown; an earlier one that arrives late is dropped. */
  protected async load(): Promise<void> {
    const call = ++this.loads;
    try {
      const answer = await this.fetch();
      if (call !== this.loads) {
        return;
      }
      this.error.set('');
      if (answer === null || Array.isArray(answer)) {
        this.rows.set(answer);
      } else if (!this.paging?.settle(answer.total)) {
        this.rows.set(answer.rows);
      }
    } catch (error) {
      if (call === this.loads) {
        this.error.set(errorMessage(error, SESSION_ENDED));
      }
    }
  }

  /** Runs one change, then reloads the list. A refusal is shown in the dialog the user is working in. */
  private async perform<T>(target: T | null, work: (target: T) => Promise<unknown>): Promise<void> {
    if (target === null || this.busy()) {
      return;
    }
    this.busy.set(true);
    this.dialogError.set('');
    try {
      await work(target);
      this.close();
      await this.load();
    } catch (error) {
      this.dialogError.set(errorMessage(error, SESSION_ENDED));
    } finally {
      this.busy.set(false);
    }
  }
}
