import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { apiErrorMessage, errorMessage } from '../../../core/api-error';
import { t } from '../../../core/i18n';
import { AuthService } from '../../../core/services/auth.service';
import {
  type AssignOptions,
  type DataAssignment,
  DataAssignmentService,
} from '../services/data-assignment.service';
import type { NodeEntry } from '../services/hierarchy.service';
import { DialogClose } from '../../../shared/components/dialog-close';
import { ServerPaging } from '../../../shared/paging';
import { Pager } from '../../../shared/components/pager';
import { NodePicker } from '../components/node-picker/node-picker';
import { ListState } from '../../../shared/components/list-state';
import { saveFile } from '../../../shared/save-file';

const SESSION_ENDED = 'Your session has ended. Sign in again.';

/**
 * Who works where. A node of level 1 to 3 is chosen a level at a time; a user given a node has it and everything below it. It is
 * set here directly, with no approval.
 */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-data-assignment',
  imports: [PageHead, ListState, ReactiveFormsModule, DialogClose, NodePicker, Pager],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './data-assignment.html',
})
export class DataAssignmentPage {
  protected readonly t = t;
  private readonly api = inject(DataAssignmentService);
  private readonly auth = inject(AuthService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly endDialog = viewChild.required<ElementRef<HTMLDialogElement>>('endDialog');

  protected readonly canCreate = computed(() => this.auth.can('data_assignment.CREATE'));
  protected readonly canEnd = computed(() => this.auth.can('data_assignment.DELETE'));
  protected readonly error = signal('');
  protected readonly dialogError = signal('');
  protected readonly busy = signal(false);
  protected readonly downloading = signal(false);

  /** The page of assignments shown; null until the first answer. */
  protected readonly rows = signal<DataAssignment[] | null>(null);
  protected readonly loaded = computed(() => this.rows() !== null);
  private readonly options = signal<AssignOptions>({ users: [], nodes: [], levelNames: [] });
  protected readonly users = computed(() => this.options().users);
  protected readonly nodes = computed(() => this.options().nodes);
  /** The level names are kept in the database ("Project" for the third); the screen calls that level Scheme. */
  protected readonly levelNames = computed(() =>
    this.options().levelNames.map((name) => (name === 'Project' ? t('Scheme') : name)),
  );

  // List
  /** The node the list is narrowed to: the people who work there (placed at it, below it or above it). */
  protected readonly nodeFilter = signal<NodeEntry | null>(null);
  /** The assignments in force, one row each, filtered and searched on the server. */
  protected readonly paging = new ServerPaging(() => void this.load());
  private loads = 0;

  // Form
  protected readonly adding = signal(false);
  protected readonly fields = inject(NonNullableFormBuilder).group({
    nodeCd: [0, Validators.min(1)],
    userId: ['', Validators.required],
  });

  protected readonly ending = signal<DataAssignment | null>(null);

  constructor() {
    void this.load();
    void this.loadOptions();
  }

  protected filterBy(node: NodeEntry | null): void {
    this.nodeFilter.set(node);
    this.paging.restart();
  }

  /** Downloads the whole list as CSV, narrowed by the same node and search as the screen. */
  protected async download(): Promise<void> {
    this.downloading.set(true);
    try {
      const node = this.nodeFilter()?.cd;
      const q = this.paging.q();
      saveFile(
        await this.api.csv({ ...(q ? { q } : {}), ...(node === undefined ? {} : { node }) }),
        'access-management.csv',
      );
      this.error.set('');
    } catch (error) {
      this.error.set(await apiErrorMessage(error, SESSION_ENDED));
    } finally {
      this.downloading.set(false);
    }
  }

  /** The node chosen on the form. */
  protected place(node: NodeEntry | null): void {
    const { nodeCd } = this.fields.controls;
    nodeCd.setValue(node?.cd ?? 0);
    nodeCd.markAsTouched();
  }

  protected open(): void {
    this.fields.reset({ nodeCd: 0, userId: '' });
    this.dialogError.set('');
    this.adding.set(true);
  }

  /** The list comes back with its node picker and search empty, so the list is not narrowed either. */
  protected backToList(): void {
    this.adding.set(false);
    this.nodeFilter.set(null);
    this.paging.q.set('');
    this.paging.restart();
  }

  protected async save(): Promise<void> {
    if (this.busy()) {
      return;
    }
    if (this.fields.invalid) {
      this.fields.markAllAsTouched();
      // After the page has drawn the errors, bring the first one into view.
      requestAnimationFrame(() => {
        const invalid = this.host.nativeElement.querySelector<HTMLElement>('.is-invalid');
        invalid?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        invalid?.focus();
      });
      return;
    }
    const { nodeCd, userId } = this.fields.getRawValue();
    await this.change(async () => {
      await this.api.assign(Number(userId), nodeCd);
      this.backToList();
    }, false);
  }

  protected ask(assignment: DataAssignment): void {
    this.dialogError.set('');
    this.ending.set(assignment);
    this.endDialog().nativeElement.showModal();
  }

  protected async confirm(): Promise<void> {
    const assignment = this.ending();
    if (!assignment || this.busy()) {
      return;
    }
    await this.change(async () => {
      await this.api.end(assignment.id);
      this.endDialog().nativeElement.close();
    });
  }

  /** Runs one change, then reads the list again (unless the change did). A refusal is shown where the person is working. */
  private async change(work: () => Promise<void>, reload = true): Promise<void> {
    this.busy.set(true);
    this.dialogError.set('');
    try {
      await work();
      if (reload) {
        await this.load();
      }
    } catch (error) {
      this.dialogError.set(errorMessage(error, SESSION_ENDED));
    } finally {
      this.busy.set(false);
    }
  }

  /** Only the answer to the latest load is shown; an earlier one that arrives late is dropped. */
  private async load(): Promise<void> {
    const call = ++this.loads;
    const node = this.nodeFilter()?.cd;
    try {
      const { rows, total } = await this.api.list({
        ...this.paging.query(),
        ...(node === undefined ? {} : { node }),
      });
      if (call === this.loads && !this.paging.settle(total)) {
        this.rows.set(rows);
        this.error.set('');
      }
    } catch (error) {
      if (call === this.loads) {
        this.error.set(errorMessage(error, SESSION_ENDED));
      }
    }
  }

  /** The users and places the form and the filter offer; they do not change with the page shown. */
  private async loadOptions(): Promise<void> {
    try {
      this.options.set(await this.api.options());
    } catch (error) {
      this.error.set(errorMessage(error, SESSION_ENDED));
    }
  }
}
