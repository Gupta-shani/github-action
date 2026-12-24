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
import { errorMessage } from '../../../core/api-error';
import { t } from '../../../core/i18n';
import { AuthService } from '../../../core/services/auth.service';
import { HierarchyService, type NodeEntry } from '../services/hierarchy.service';
import { DialogClose } from '../../../shared/components/dialog-close';
import { ServerPaging } from '../../../shared/paging';
import { Pager } from '../../../shared/components/pager';
import { ListState } from '../../../shared/components/list-state';

const SESSION_ENDED = 'Your session has ended. Sign in again.';

/** The two kinds of node this screen manages: a zone under the authority, and a Project under a zone. */
type Kind = 'zone' | 'Project';
/** Where each kind sits, and the node type it is stored with (a code value of the master data). */
const KINDS: Record<Kind, { level: number; nodeType: string }> = {
  zone: { level: 2, nodeType: 'Zone' },
  Project: { level: 3, nodeType: 'Project' },
};
const kindOf = (node: NodeEntry): Kind => (node.level === KINDS.zone.level ? 'zone' : 'Project');

/** The form: a new zone or Project, or the node being edited. */
interface Form {
  kind: Kind;
  node: NodeEntry | null;
}

/**
 * Zones (level 2) and their Projects (level 3). The authority above them (level 1) is set up once and is not shown:
 * a new zone goes under it by itself.
 */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-hierarchy',
  imports: [PageHead, ListState, ReactiveFormsModule, DialogClose, Pager],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './hierarchy.html',
})
export class Hierarchy {
  protected readonly t = t;
  private readonly api = inject(HierarchyService);
  private readonly auth = inject(AuthService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly viewDialog = viewChild.required<ElementRef<HTMLDialogElement>>('viewDialog');
  private readonly deactivateDialog =
    viewChild.required<ElementRef<HTMLDialogElement>>('deactivateDialog');

  protected readonly canCreate = computed(() => this.auth.can('hierarchy_admin.CREATE'));
  protected readonly canUpdate = computed(() => this.auth.can('hierarchy_admin.UPDATE'));
  protected readonly error = signal('');
  protected readonly dialogError = signal('');
  protected readonly busy = signal(false);

  // The authority and the zones
  private readonly top = signal<NodeEntry[]>([]);
  protected readonly authority = computed(() => this.top().find((n) => n.level === 1) ?? null);
  protected readonly zones = computed(() => this.top().filter((n) => n.level === KINDS.zone.level));

  // List: a page of the schemes, from the server; null until it has arrived
  protected readonly rows = signal<NodeEntry[] | null>(null);
  protected readonly loaded = computed(() => this.rows() !== null);
  protected readonly zoneFilter = signal('');
  protected readonly paging = new ServerPaging(() => void this.loadPage());

  // Form
  protected readonly form = signal<Form | null>(null);
  protected readonly fields = inject(NonNullableFormBuilder).group({
    zoneCd: ['', Validators.required],
    name: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(500)]],
  });

  // Dialogs
  protected readonly viewing = signal<NodeEntry | null>(null);
  protected readonly deactivating = signal<NodeEntry | null>(null);

  constructor() {
    void this.load();
  }

  protected pickZone(zone: string): void {
    this.zoneFilter.set(zone);
    this.paging.restart();
  }

  /** Opens the form for a new node of `kind`, or for `node`. A Project stays in its zone, so the zone is fixed on edit. */
  protected open(kind: Kind, node: NodeEntry | null = null): void {
    const { zoneCd } = this.fields.controls;
    this.fields.reset({
      zoneCd: node?.parentCd ? String(node.parentCd) : '',
      name: node?.name ?? '',
    });
    if (kind === 'Project' && !node) {
      zoneCd.enable();
    } else {
      zoneCd.disable();
    }
    this.dialogError.set('');
    this.form.set({ kind, node });
  }

  protected edit(node: NodeEntry): void {
    this.open(kindOf(node), node);
  }

  protected backToList(): void {
    this.form.set(null);
  }

  protected async save(): Promise<void> {
    const form = this.form();
    if (!form || this.busy()) {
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
    const { zoneCd, name } = this.fields.getRawValue();
    // The code is made by the server from the name. A zone goes under the authority, a Project under the zone that was chosen.
    const parentCd = form.kind === 'zone' ? (this.authority()?.cd ?? 0) : Number(zoneCd);
    const node = {
      name: name.trim(),
      nodeType: form.node?.nodeType ?? KINDS[form.kind].nodeType,
    };
    await this.change(async () => {
      await (form.node
        ? this.api.update(form.node.cd, node)
        : this.api.create({ ...node, parentCd }));
      this.backToList();
    });
  }

  // View and deactivate
  protected showPath(node: NodeEntry): void {
    this.viewing.set(node);
    this.viewDialog().nativeElement.showModal();
  }

  protected ask(node: NodeEntry): void {
    this.dialogError.set('');
    this.deactivating.set(node);
    this.deactivateDialog().nativeElement.showModal();
  }

  protected async confirm(): Promise<void> {
    const node = this.deactivating();
    if (!node || this.busy()) {
      return;
    }
    await this.change(async () => {
      await this.api.deactivate(node.cd);
      this.deactivateDialog().nativeElement.close();
    });
  }

  /** Runs one change, then reads the tree again. A refusal is shown where the person is working. */
  private async change(work: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.dialogError.set('');
    try {
      await work();
      await this.load();
    } catch (error) {
      this.dialogError.set(errorMessage(error, SESSION_ENDED));
    } finally {
      this.busy.set(false);
    }
  }

  /** The authority and the zones, then the page of schemes on view. */
  private async load(): Promise<void> {
    try {
      this.top.set(await this.api.top());
      this.error.set('');
    } catch (error) {
      this.error.set(errorMessage(error, SESSION_ENDED));
    }
    await this.loadPage();
  }

  /** Only the answer of the latest load is shown. */
  private async loadPage(): Promise<void> {
    const call = this.paging.begin();
    const zone = this.zoneFilter();
    try {
      const { rows, total } = await this.api.projects({
        ...this.paging.query(),
        ...(zone ? { zoneCd: +zone } : {}),
      });
      if (this.paging.latest(call) && !this.paging.settle(total)) {
        this.rows.set(rows);
        this.error.set('');
      }
    } catch (error) {
      if (this.paging.latest(call)) {
        this.error.set(errorMessage(error, SESSION_ENDED));
      }
    }
  }
}
