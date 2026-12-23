import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { CrudPage } from '../crud-page';
import { type Action, AccessService } from '../services/access.service';
import { DialogClose } from '../../../shared/components/dialog-close';
import { Pager } from '../../../shared/components/pager';
import { type Page, ServerPaging } from '../../../shared/paging';
import { ListState } from '../../../shared/components/list-state';

/** The things a user can do, such as View or Approve. An action on a resource is a permission. */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-actions',
  imports: [PageHead, ListState, ReactiveFormsModule, DialogClose, Pager],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './actions.html',
})
export class Actions extends CrudPage<Action> {
  private readonly api = inject(AccessService);
  protected override readonly resource = 'action_admin';
  protected override readonly paging = new ServerPaging(() => void this.load());

  protected readonly form = inject(NonNullableFormBuilder).group({
    code: ['', [Validators.required, Validators.pattern(/^[A-Z][A-Z0-9_]{0,29}$/)]],
    name: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(100)]],
    active: [true],
  });

  constructor() {
    super();
    void this.load();
  }

  protected fetch(): Promise<Page<Action>> {
    return this.api.actions(this.paging.query());
  }

  /** The code of an existing action is fixed, and a built-in action stays active. */
  protected fill(action: Action | 'new'): void {
    this.form.enable();
    if (action === 'new') {
      this.form.controls.active.setValue(true);
      return;
    }
    this.form.patchValue(action);
    this.form.controls.code.disable();
    if (action.system) {
      this.form.controls.active.disable();
    }
  }

  protected store(action: Action | 'new'): Promise<unknown> {
    const { code, ...values } = this.form.getRawValue();
    return action === 'new'
      ? this.api.createAction({ code, ...values })
      : this.api.updateAction(action.id, values);
  }

  protected erase(action: Action): Promise<void> {
    return this.api.removeAction(action.id);
  }

  protected upperCaseCode(): void {
    const { code } = this.form.controls;
    code.setValue(code.value.toUpperCase());
  }
}
