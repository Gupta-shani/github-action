import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { CatalogTabs } from '../components/catalog-tabs/catalog-tabs';
import { CrudPage } from '../crud-page';
import {
  AccessService,
  type CatalogChoice,
  type CatalogPermission,
} from '../services/access.service';
import { DialogClose } from '../../../shared/components/dialog-close';
import { Pager } from '../../../shared/components/pager';
import { type Page, ServerPaging } from '../../../shared/paging';
import { ListState } from '../../../shared/components/list-state';

/** Which actions exist on which resource. Each pair is a permission that can be ticked on a role or aimed at by a policy. */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-resource-action-mapping',
  imports: [PageHead, ListState, ReactiveFormsModule, CatalogTabs, DialogClose, Pager],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './resource-action-mapping.html',
})
export class ResourceActionMapping extends CrudPage<CatalogPermission> {
  private readonly api = inject(AccessService);
  protected override readonly resource = 'resource_action_mapping_admin';
  protected override readonly paging = new ServerPaging(() => void this.load());

  protected readonly form = inject(NonNullableFormBuilder).group({
    resourceId: ['', Validators.required],
    actionId: ['', Validators.required],
    description: ['', Validators.maxLength(500)],
    active: [true],
  });
  /** Every resource and every active action, for the filter and the form. */
  protected readonly resources = signal<CatalogChoice[]>([]);
  protected readonly actions = signal<CatalogChoice[]>([]);
  /** The resource whose permissions are shown; empty shows all. */
  protected readonly filter = signal('');

  constructor() {
    super();
    void this.load();
    void this.loadChoices();
  }

  protected pickResource(resource: string): void {
    this.filter.set(resource);
    this.paging.restart();
  }

  protected fetch(): Promise<Page<CatalogPermission>> {
    const resource = this.filter();
    return this.api.permissions({
      ...this.paging.query(),
      ...(resource ? { resourceId: +resource } : {}),
    });
  }

  private async loadChoices(): Promise<void> {
    try {
      const { resources, actions } = await this.api.permissionChoices();
      this.resources.set(resources);
      this.actions.set(actions);
    } catch {
      // The list still works; the filter and the form wait for the next try.
    }
  }

  /** What a permission is about cannot change: only its description and whether it is active. */
  protected fill(permission: CatalogPermission | 'new'): void {
    const { resourceId, actionId, active } = this.form.controls;
    if (permission === 'new') {
      resourceId.enable();
      actionId.enable();
      resourceId.setValue(this.filter());
      active.setValue(true);
      return;
    }
    this.form.patchValue({
      resourceId: String(permission.resourceId),
      description: permission.description ?? '',
      active: permission.active,
    });
    resourceId.disable();
    actionId.disable();
    active[permission.system ? 'disable' : 'enable']();
  }

  protected store(permission: CatalogPermission | 'new'): Promise<unknown> {
    const { resourceId, actionId, ...values } = this.form.getRawValue();
    return permission === 'new'
      ? this.api.createPermission({
          resourceId: Number(resourceId),
          actionId: Number(actionId),
          ...values,
        })
      : this.api.updatePermission(permission.id, values);
  }

  protected erase(permission: CatalogPermission): Promise<void> {
    return this.api.removePermission(permission.id);
  }
}
