import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { CrudPage } from '../crud-page';
import { type Field, MasterDataService } from '../services/master-data.service';
import { DialogClose } from '../../../shared/components/dialog-close';
import { Pager } from '../../../shared/components/pager';
import { type Page, ServerPaging } from '../../../shared/paging';
import { ListState } from '../../../shared/components/list-state';

/** The fields that have a list of code values, for example "Survey status". */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-fields',
  imports: [PageHead, ListState, ReactiveFormsModule, DialogClose, Pager],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './fields.html',
})
export class Fields extends CrudPage<Field> {
  protected override readonly resource = 'field_admin';
  private readonly api = inject(MasterDataService);
  protected override readonly paging = new ServerPaging(() => void this.load());

  protected readonly form = inject(NonNullableFormBuilder).group({
    code: [
      '',
      [Validators.required, Validators.pattern(/^(?=.*[A-Za-z0-9])[A-Za-z0-9_.-]{1,50}$/)],
    ],
    businessName: ['', [Validators.required, Validators.pattern(/\S/)]],
    technicalName: ['', [Validators.required, Validators.pattern(/\S/)]],
    domainCode: [''],
  });

  constructor() {
    super();
    void this.load();
  }

  protected fetch(): Promise<Page<Field>> {
    return this.api.fields(this.paging.query());
  }

  protected fill(field: Field | 'new'): void {
    const { code } = this.form.controls;
    if (field === 'new') {
      code.enable();
    } else {
      this.form.patchValue({ ...field, domainCode: field.domainCode ?? '' });
      code.disable();
    }
  }

  protected store(field: Field | 'new'): Promise<void> {
    const { code, ...values } = this.form.getRawValue();
    return field === 'new'
      ? this.api.createField({ code, ...values })
      : this.api.updateField(field.code, values);
  }

  protected erase(field: Field): Promise<void> {
    return this.api.removeField(field.code);
  }
}
