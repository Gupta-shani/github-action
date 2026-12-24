import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  computed,
  inject,
  signal,
  viewChild,
  type WritableSignal,
} from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { errorMessage } from '../../../core/api-error';
import { AuthService } from '../../../core/services/auth.service';
import { type UserFields, type UserRow, UsersService } from '../services/users.service';
import { type Key, t } from '../../../core/i18n';
import { DialogClose } from '../../../shared/components/dialog-close';
import { ServerPaging } from '../../../shared/paging';
import { Pager } from '../../../shared/components/pager';
import { ListState } from '../../../shared/components/list-state';
import { initials } from '../../../shared/initials';

// The API enforces the same limits and the password's character-class rules; these only save a round trip.
const USERNAME_MAX_LENGTH = 20;
const PASSWORD_MIN_LENGTH = 12;
const PASSWORD_MAX_LENGTH = 64;

interface Action {
  kind: 'reset' | 'deactivate' | 'activate';
  user: UserRow;
}

/** How each status is shown: its words and the theme colours of its chip; the other statuses need attention. */
const STATUS: Record<UserRow['status'], { label: Key; chip: string }> = {
  ACTIVE: { label: 'Active', chip: 'bg-good-soft text-good' },
  DISABLED: { label: 'Deactivated', chip: 'bg-surface-2 text-label' },
  PENDING: { label: 'Pending', chip: 'bg-warn-soft text-warn' },
  LOCKED: { label: 'Locked', chip: 'bg-warn-soft text-warn' },
  SUSPENDED: { label: 'Suspended', chip: 'bg-warn-soft text-warn' },
};

import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-users',
  imports: [PageHead, ListState, DatePipe, ReactiveFormsModule, DialogClose, Pager],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './users.html',
})
export class Users {
  protected readonly initials = initials;
  protected readonly t = t;
  private readonly api = inject(UsersService);
  private readonly auth = inject(AuthService);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly formDialog = viewChild.required<ElementRef<HTMLDialogElement>>('formDialog');
  private loads = 0;

  protected readonly usernameMaxLength = USERNAME_MAX_LENGTH;
  protected readonly passwordMinLength = PASSWORD_MIN_LENGTH;
  protected readonly passwordMaxLength = PASSWORD_MAX_LENGTH;
  protected readonly canCreate = computed(() => this.auth.can('user_admin.CREATE'));
  protected readonly canUpdate = computed(() => this.auth.can('user_admin.UPDATE'));
  /** The page of users shown; null until the first answer. */
  protected readonly rows = signal<UserRow[] | null>(null);
  protected readonly paging = new ServerPaging(() => void this.load());
  /** The row being edited, 'new' for the create form, or null when the form dialog is closed. */
  protected readonly editing = signal<UserRow | 'new' | null>(null);
  protected readonly action = signal<Action | null>(null);
  protected readonly error = signal('');
  protected readonly formError = signal('');
  protected readonly dialogError = signal('');
  /** What the last change did, said once it is saved (cleared when the next change starts). */
  protected readonly saved = signal('');
  protected readonly busy = signal(false);

  protected readonly form = this.fb.group({
    fullName: ['', [Validators.required, Validators.maxLength(100)]],
    employeeCode: ['', Validators.maxLength(50)],
    username: [
      '',
      [
        Validators.required,
        Validators.minLength(3),
        Validators.maxLength(USERNAME_MAX_LENGTH),
        Validators.pattern(/^[a-z0-9][a-z0-9._-]*$/i),
      ],
    ],
    mobile: ['', [Validators.required, Validators.pattern(/^[6-9]\d{9}$/)]],
    email: ['', [Validators.email, Validators.maxLength(254)]],
    designation: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(100)]],
    password: [
      '',
      [
        Validators.required,
        Validators.minLength(PASSWORD_MIN_LENGTH),
        Validators.maxLength(PASSWORD_MAX_LENGTH),
      ],
    ],
  });
  protected readonly resetPassword = this.fb.control('', [
    Validators.required,
    Validators.minLength(PASSWORD_MIN_LENGTH),
    Validators.maxLength(PASSWORD_MAX_LENGTH),
  ]);

  constructor() {
    void this.load();
  }

  protected readonly status = STATUS;

  protected open(user: UserRow | 'new'): void {
    const { username, password } = this.form.controls;
    this.form.reset();
    if (user === 'new') {
      username.enable();
      password.enable();
    } else {
      this.form.patchValue({
        fullName: user.fullName,
        employeeCode: user.employeeCode ?? '',
        username: user.username,
        mobile: user.mobile ?? '',
        email: user.email ?? '',
        designation: user.designation ?? '',
      });
      username.disable();
      password.disable();
    }
    this.formError.set('');
    this.editing.set(user);
    this.formDialog().nativeElement.showModal();
  }

  /** A mobile number is typed as digits only, ten at most. */
  protected digitsOnly(input: HTMLInputElement): void {
    input.value = input.value.replace(/\D/g, '').slice(0, 10);
    this.form.controls.mobile.setValue(input.value);
  }

  protected closeForm(): void {
    this.formDialog().nativeElement.close();
  }

  protected async save(): Promise<void> {
    const editing = this.editing();
    if (!editing || this.busy()) {
      return;
    }
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const { username, password, fullName, employeeCode, mobile, email, designation } =
      this.form.getRawValue();
    const fields: UserFields = {
      fullName,
      mobile,
      designation: designation.trim(),
      ...(employeeCode && { employeeCode }),
      ...(email && { email }),
    };
    await this.perform(
      () =>
        editing === 'new'
          ? this.api.create({ ...fields, username, password })
          : this.api.update(editing.id, fields),
      this.formError,
      () => this.closeForm(),
      editing === 'new' ? t('User {0} created.', fullName) : t('Changes to {0} saved.', fullName),
    );
  }

  protected ask(kind: Action['kind'], user: UserRow): void {
    this.resetPassword.reset();
    this.dialogError.set('');
    this.action.set({ kind, user });
    this.dialog().nativeElement.showModal();
  }

  protected closeDialog(): void {
    this.dialog().nativeElement.close();
  }

  protected async confirm(): Promise<void> {
    const action = this.action();
    if (!action || this.busy()) {
      return;
    }
    if (action.kind === 'reset' && this.resetPassword.invalid) {
      this.resetPassword.markAsTouched();
      return;
    }
    const { id } = action.user;
    await this.perform(
      () =>
        action.kind === 'reset'
          ? this.api.resetPassword(id, this.resetPassword.value)
          : this.api.setActive(id, action.kind === 'activate'),
      this.dialogError,
      () => this.closeDialog(),
      action.kind === 'reset'
        ? t(
            'Temporary password set for {0}. They must change it at the next login.',
            action.user.fullName,
          )
        : action.kind === 'activate'
          ? t('{0} can sign in again.', action.user.fullName)
          : t('{0} is deactivated and signed out everywhere.', action.user.fullName),
    );
  }

  /** Runs one change, then reloads the list. A refusal is shown where the user is working. */
  private async perform(
    work: () => Promise<unknown>,
    failure: WritableSignal<string>,
    done: () => void,
    message: string,
  ): Promise<void> {
    this.busy.set(true);
    failure.set('');
    this.saved.set('');
    try {
      await work();
      done();
      this.saved.set(message);
      await this.load();
    } catch (error) {
      failure.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    } finally {
      this.busy.set(false);
    }
  }

  /** Only the answer to the latest load is shown; an earlier one that arrives late is dropped. */
  private async load(): Promise<void> {
    const call = ++this.loads;
    try {
      const { rows, total } = await this.api.list(this.paging.query());
      if (call === this.loads && !this.paging.settle(total)) {
        this.rows.set(rows);
        this.error.set('');
      }
    } catch (error) {
      if (call === this.loads) {
        this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
      }
    }
  }
}
