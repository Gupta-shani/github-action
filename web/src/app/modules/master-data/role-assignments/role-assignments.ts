import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { errorMessage } from '../../../core/api-error';
import { CrudPage } from '../crud-page';
import { type Page, ServerPaging } from '../../../shared/paging';
import { Pager } from '../../../shared/components/pager';
import {
  type Assignment,
  type AssignmentOptions,
  type AssignmentStatus,
  RolesService,
} from '../services/roles.service';
import { DialogClose } from '../../../shared/components/dialog-close';
import { ListState } from '../../../shared/components/list-state';

/** One line of the list: a user, with every assignment of that user in the list. */
interface UserAssignments {
  userId: number;
  username: string;
  userName: string;
  places: string | null;
  status: AssignmentStatus;
  assignments: Assignment[];
  /** The roles, separated by commas. */
  roles: string;
  givenBy: string;
  /** The earliest start. */
  from: string;
  /** The latest end; null when any of the roles has no end. */
  last: Assignment | null;
}

/** One line per user, in the order the users first appear. */
function byUser(assignments: Assignment[]): UserAssignments[] {
  const users = new Map<number, Assignment[]>();
  for (const assignment of assignments) {
    users.set(assignment.userId, [...(users.get(assignment.userId) ?? []), assignment]);
  }
  return [...users.values()].map((list) => {
    const [first] = list as [Assignment, ...Assignment[]];
    const ended = list.filter((item) => item.until !== null);
    return {
      userId: first.userId,
      username: first.username,
      userName: first.userName,
      places: list.find((item) => item.places)?.places ?? null,
      status: first.status,
      assignments: list,
      roles: list.map((item) => item.roleName).join(', '),
      givenBy: [...new Set(list.map((item) => item.givenBy))].join(', '),
      from: list.map((item) => item.from).reduce((a, b) => (a < b ? a : b)),
      last:
        ended.length < list.length ? null : ended.reduce((a, b) => (a.until! > b.until! ? a : b)),
    };
  });
}

/**
 * Who holds which role. A role says what a user may do; where is set on the Access management screen. An assignment starts
 * when it is given. Nothing is deleted: it is revoked, with its reason.
 */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-role-assignments',
  imports: [PageHead, ListState, DatePipe, ReactiveFormsModule, DialogClose, Pager],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './role-assignments.html',
})
export class RoleAssignments extends CrudPage<Assignment> {
  private readonly api = inject(RolesService);
  private readonly builder = inject(NonNullableFormBuilder);
  protected override readonly resource = 'role_assignment';

  protected readonly form = this.builder.group({
    userId: ['', Validators.required],
    roleId: ['', Validators.required],
    until: [''],
    reason: ['', [Validators.required, Validators.pattern(/\S.*\S.*\S/)]],
  });
  /** Why an assignment is revoked. */
  protected readonly reason = this.builder.control('', [
    Validators.required,
    Validators.pattern(/\S.*\S.*\S/),
  ]);
  protected readonly options = signal<AssignmentOptions>({
    users: [],
    roles: [],
    resourceNames: {},
    actionNames: {},
  });
  /** The user whose roles are listed in the popup, to pick the one to revoke. */
  protected readonly picking = signal<UserAssignments | null>(null);
  private readonly rolesDialog = viewChild.required<ElementRef<HTMLDialogElement>>('rolesDialog');
  /** The list shows the assignments in force; the filter switches to the revoked ones. */
  protected readonly status = signal<AssignmentStatus>('ACTIVE');
  /** A page of users (searched on the server), each with all their assignments of the status. */
  protected override readonly paging = new ServerPaging(() => void this.load());
  protected readonly shown = computed(() => byUser(this.rows() ?? []));
  private readonly roleId = toSignal(this.form.controls.roleId.valueChanges, { initialValue: '' });
  /** What the role chosen in the form allows, by resource, so the person sees what they are giving. */
  protected readonly allowed = computed(() => {
    const { resourceNames, actionNames } = this.options();
    const role = this.options().roles.find((item) => String(item.id) === this.roleId());
    const resources = new Map<string, string[]>();
    for (const permission of role?.permissions ?? []) {
      const [resource = '', action = ''] = permission.split('.');
      resources.set(resource, [...(resources.get(resource) ?? []), actionNames[action] ?? action]);
    }
    return role
      ? [...resources].map(([code, actions]) => ({
          code,
          name: resourceNames[code] ?? code,
          actions,
        }))
      : null;
  });
  protected readonly today = new Date().toISOString().slice(0, 10);

  constructor() {
    super();
    void this.load();
    void this.loadOptions();
  }

  protected fetch(): Promise<Page<Assignment>> {
    return this.api.assignments({ ...this.paging.query(), status: this.status() });
  }

  /** What the form offers; it does not change with the page shown. */
  private async loadOptions(): Promise<void> {
    try {
      this.options.set(await this.api.assignmentOptions());
    } catch (error) {
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }

  protected fill(): void {
    this.form.enable();
  }

  protected showStatus(status: string): void {
    this.status.set(status === 'REVOKED' ? 'REVOKED' : 'ACTIVE');
    this.paging.restart();
  }

  protected store(): Promise<unknown> {
    const { userId, roleId, until, ...rest } = this.form.getRawValue();
    return this.api.assign({
      ...rest,
      userId: Number(userId),
      roleId: Number(roleId),
      // The whole last day counts.
      ...(until ? { until: new Date(`${until}T23:59:59`).toISOString() } : {}),
    });
  }

  /**
   * One role is revoked at once; for several, the person first picks the role from a list. The user's roles in force are
   * read afresh, all of them, whatever the page and the search show.
   */
  protected async askUser(user: UserAssignments): Promise<void> {
    this.error.set('');
    try {
      const { rows } = await this.api.assignments({
        q: '',
        limit: 1,
        offset: 0,
        status: 'ACTIVE',
        userId: user.userId,
      });
      if (rows.length === 0) {
        // Revoked meanwhile, or ended on its last day: the list is out of date.
        await this.load();
      } else if (rows.length === 1) {
        this.ask(rows[0]!);
      } else {
        this.picking.set({ ...user, assignments: rows });
        this.rolesDialog().nativeElement.showModal();
      }
    } catch (error) {
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }

  protected askRole(row: Assignment): void {
    this.rolesDialog().nativeElement.close();
    this.ask(row);
  }

  protected ask(row: Assignment): void {
    this.reason.reset();
    this.askDelete(row);
  }

  protected revoke(): Promise<void> {
    if (this.reason.invalid) {
      this.reason.markAsTouched();
      return Promise.resolve();
    }
    return this.remove();
  }

  protected erase(row: Assignment): Promise<unknown> {
    return this.api.revokeAssignment(row.id, this.reason.value.trim());
  }
}
