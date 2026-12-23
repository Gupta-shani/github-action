import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { CatalogTabs } from '../components/catalog-tabs/catalog-tabs';
import { CrudPage } from '../crud-page';
import { AccessService, type CatalogChoice, type Resource } from '../services/access.service';
import { DialogClose } from '../../../shared/components/dialog-close';
import { Pager } from '../../../shared/components/pager';
import { type Page, ServerPaging } from '../../../shared/paging';
import { ListState } from '../../../shared/components/list-state';

/** What needs protecting: a screen. It has a code, a name and a description. */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-resources',
  imports: [PageHead, ListState, ReactiveFormsModule, CatalogTabs, DialogClose, Pager],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './resources.html',
})
export class Resources extends CrudPage<Resource> {
  private readonly api = inject(AccessService);
  protected override readonly resource = 'resource_admin';
  protected override readonly paging = new ServerPaging(() => void this.load());

  protected readonly form = inject(NonNullableFormBuilder).group({
    code: ['', [Validators.required, Validators.pattern(/^[a-z][a-z0-9_]{1,49}$/)]],
    name: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(100)]],
    description: ['', Validators.maxLength(500)],
    active: [true],
  });
  /** Every resource, for the filter. */
  protected readonly choices = signal<CatalogChoice[]>([]);
  /** The screen (resource) picked in the filter; empty shows all. */
  protected readonly screen = signal('');

  constructor() {
    super();
    void this.load();
    void this.loadChoices();
  }

  protected pickScreen(screen: string): void {
    this.screen.set(screen);
    this.paging.restart();
  }

  protected fetch(): Promise<Page<Resource>> {
    const screen = this.screen();
    return this.api.resources({ ...this.paging.query(), ...(screen ? { id: +screen } : {}) });
  }

  private async loadChoices(): Promise<void> {
    this.choices.set(await this.api.resourceChoices().catch(() => this.choices()));
  }

  protected fill(resource: Resource | 'new'): void {
    const { code, active } = this.form.controls;
    if (resource === 'new') {
      code.enable();
      active.setValue(true);
      return;
    }
    this.form.patchValue({ ...resource, description: resource.description ?? '' });
    code.disable();
    // A screen of the portal cannot be made inactive: the box is there to be read, not changed.
    active[resource.system ? 'disable' : 'enable']();
  }

  protected store(resource: Resource | 'new'): Promise<unknown> {
    const { code, ...values } = this.form.getRawValue();
    const saved =
      resource === 'new'
        ? this.api.createResource({ code, ...values })
        : this.api.updateResource(resource.id, values);
    return saved.then(() => this.loadChoices());
  }

  protected erase(resource: Resource): Promise<void> {
    return this.api.removeResource(resource.id).then(() => this.loadChoices());
  }
}
