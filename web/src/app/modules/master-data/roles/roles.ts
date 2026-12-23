import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { CrudPage } from '../crud-page';
import { type Page, ServerPaging } from '../../../shared/paging';
import { Pager } from '../../../shared/components/pager';
import { type ResourceGroup, groupPermissions } from '../permission-groups';
import { type Role, type RoleUser, RolesService } from '../services/roles.service';
import { errorMessage } from '../../../core/api-error';
import { DialogClose } from '../../../shared/components/dialog-close';
import { ListState } from '../../../shared/components/list-state';

/** The roles users can be given, and what each role may do. Access to a resource belongs to a role, never to one user. */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-roles',
  imports: [PageHead, ListState, ReactiveFormsModule, DialogClose, Pager],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './roles.html',
})
export class Roles extends CrudPage<Role> {
  private readonly api = inject(RolesService);
  protected override readonly resource = 'role_admin';
  protected override readonly paging = new ServerPaging(() => void this.load());

  private readonly mappedDialog = viewChild.required<ElementRef<HTMLDialogElement>>('mappedDialog');
  private readonly usersDialog = viewChild.required<ElementRef<HTMLDialogElement>>('usersDialog');

  protected readonly form = inject(NonNullableFormBuilder).group({
    code: ['', [Validators.required, Validators.pattern(/^[A-Z][A-Z0-9_]{1,49}$/)]],
    name: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(100)]],
    description: ['', Validators.maxLength(500)],
    active: [true],
  });
  /** Everything a role can be allowed, as the form shows it. */
  protected readonly groups = signal<ResourceGroup[]>([]);
  /** The permissions ticked in the form. */
  protected readonly picked = signal<ReadonlySet<string>>(new Set());
  /** The role whose mapped resources are shown. */
  protected readonly mapped = signal<Role | null>(null);
  /** The resources the role is mapped to, each with the actions the role has on it. */
  protected readonly mappedResources = computed(() => {
    const held = new Set(this.mapped()?.permissions);
    return this.groups()
      .map((resource) => ({
        code: resource.code,
        name: resource.name,
        actions: resource.actions.filter((action) => held.has(action.code)),
      }))
      .filter((resource) => resource.actions.length > 0);
  });
  /** The role whose users are shown, the users once they have arrived (null while they load), and why they could not. */
  protected readonly usersOf = signal<Role | null>(null);
  protected readonly roleUsers = signal<RoleUser[] | null>(null);
  protected readonly usersError = signal('');
  /** The users of the role come from the server a page at a time, searched there. */
  protected readonly usersPaging = new ServerPaging(() => void this.loadUsers());
  private userLoads = 0;
  /** True while the form was opened with View: it is for reading only, whatever the role or the permissions. */
  private readonly viewOnly = signal(false);
  /** A system role is part of the installation: its form is for reading only. */
  protected readonly readOnly = computed(() => {
    const role = this.editing();
    return role !== null && role !== 'new' && (this.viewOnly() || role.system || !this.canUpdate());
  });

  constructor() {
    super();
    void this.load();
    void this.loadPermissions();
  }

  protected fetch(): Promise<Page<Role>> {
    return this.api.roles(this.paging.query());
  }

  /** Everything a role can be allowed, once: it does not change with the page or the search. */
  private async loadPermissions(): Promise<void> {
    try {
      this.groups.set(groupPermissions(await this.api.permissions()));
    } catch (error) {
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }

  protected fill(role: Role | 'new'): void {
    this.form.enable();
    if (role === 'new') {
      this.form.controls.active.setValue(true);
      this.picked.set(new Set());
      return;
    }
    this.form.patchValue({ ...role, description: role.description ?? '' });
    this.picked.set(new Set(role.permissions));
    if (this.viewOnly() || role.system || !this.canUpdate()) {
      this.form.disable();
    } else {
      this.form.controls.code.disable();
    }
  }

  protected store(role: Role | 'new'): Promise<unknown> {
    const { code, ...values } = this.form.getRawValue();
    const body = { ...values, permissions: [...this.picked()].sort() };
    return role === 'new'
      ? this.api.createRole({ code, ...body })
      : this.api.updateRole(role.id, body);
  }

  /** Enter in a form that is only for reading must not send it. */
  protected override save(): Promise<void> {
    return this.readOnly() ? Promise.resolve() : super.save();
  }

  protected erase(role: Role): Promise<void> {
    return this.api.removeRole(role.id);
  }

  protected showMapped(role: Role): void {
    this.mapped.set(role);
    this.mappedDialog().nativeElement.showModal();
  }

  protected override open(role: Role | 'new'): void {
    this.viewOnly.set(false);
    super.open(role);
  }

  /** Opens the role for reading, even for a person who may change it. */
  protected view(role: Role): void {
    this.viewOnly.set(true);
    super.open(role);
  }

  protected showUsers(role: Role): void {
    this.usersOf.set(role);
    this.roleUsers.set(null);
    this.usersError.set('');
    this.usersDialog().nativeElement.showModal();
    this.usersPaging.q.set('');
    this.usersPaging.restart();
  }

  /** Only the answer to the latest load is shown; an earlier one that arrives late is dropped. */
  private async loadUsers(): Promise<void> {
    const role = this.usersOf();
    if (!role) {
      return;
    }
    const call = ++this.userLoads;
    try {
      const { rows, total } = await this.api.roleUsers(role.id, this.usersPaging.query());
      if (call === this.userLoads && !this.usersPaging.settle(total)) {
        this.roleUsers.set(rows);
        this.usersError.set('');
      }
    } catch (error) {
      if (call === this.userLoads) {
        this.usersError.set(errorMessage(error, 'Your session has ended. Sign in again.'));
      }
    }
  }

  protected allPicked(resource: ResourceGroup): boolean {
    return resource.actions.every((action) => this.picked().has(action.code));
  }

  protected toggle(code: string): void {
    this.setPicked([code], !this.picked().has(code));
  }

  protected toggleAll(resource: ResourceGroup): void {
    this.setPicked(
      resource.actions.map((action) => action.code),
      !this.allPicked(resource),
    );
  }

  protected upperCaseCode(): void {
    const { code } = this.form.controls;
    code.setValue(code.value.toUpperCase());
  }

  private setPicked(codes: string[], on: boolean): void {
    const next = new Set(this.picked());
    for (const code of codes) {
      if (on) {
        next.add(code);
      } else {
        next.delete(code);
      }
    }
    this.picked.set(next);
  }
}
