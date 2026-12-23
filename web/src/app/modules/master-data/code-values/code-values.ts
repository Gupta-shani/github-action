import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { CrudPage } from '../crud-page';
import { type CodeValue, type Field, MasterDataService } from '../services/master-data.service';
import { DialogClose } from '../../../shared/components/dialog-close';
import { Pager } from '../../../shared/components/pager';
import { type Page, ServerPaging } from '../../../shared/paging';
import { ListState } from '../../../shared/components/list-state';

/** The code values of one field: the choices a dropdown of the portal offers, each a code and the text shown for it. */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-code-values',
  imports: [PageHead, ListState, ReactiveFormsModule, DialogClose, Pager],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './code-values.html',
})
export class CodeValues extends CrudPage<CodeValue> {
  protected override readonly resource = 'code_value_admin';
  private readonly api = inject(MasterDataService);
  protected override readonly paging = new ServerPaging(() => void this.load());

  protected readonly fields = signal<Field[]>([]);
  protected readonly fieldCode = signal('');
  protected readonly form = inject(NonNullableFormBuilder).group({
    code: ['', [Validators.required, Validators.pattern(/\S/)]],
    value: ['', [Validators.required, Validators.pattern(/\S/)]],
  });

  constructor() {
    super();
    void this.load();
  }

  protected selectField(code: string): void {
    this.fieldCode.set(code);
    this.paging.restart();
  }

  /** The fields for the dropdown the first time, then a page of the values of the chosen field. */
  protected async fetch(): Promise<Page<CodeValue> | null> {
    if (this.fields().length === 0) {
      this.fields.set(await this.api.fieldChoices());
    }
    if (!this.fieldCode()) {
      this.paging.settle(0);
      return null;
    }
    return this.api.codeValues(this.fieldCode(), this.paging.query());
  }

  protected fill(codeValue: CodeValue | 'new'): void {
    const { code } = this.form.controls;
    if (codeValue === 'new') {
      code.enable();
    } else {
      this.form.patchValue(codeValue);
      code.disable();
    }
  }

  protected store(codeValue: CodeValue | 'new'): Promise<unknown> {
    const { code, value } = this.form.getRawValue();
    return codeValue === 'new'
      ? this.api.createCodeValue({ fieldCode: this.fieldCode(), code, value })
      : this.api.updateCodeValue(codeValue.id, value);
  }

  protected erase(codeValue: CodeValue): Promise<void> {
    return this.api.removeCodeValue(codeValue.id);
  }
}
