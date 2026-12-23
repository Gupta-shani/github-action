import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { errorMessage } from '../../../../core/api-error';
import {
  EXPORT_FORMATS,
  type ExportFormat,
  type FeatureRow,
  GisService,
  type GisLayer,
} from '../../../../core/services/gis.service';
import { RULE_OPS, type RuleCondition, type RuleOp, formatNumber } from '../../../../shared/map/style.model';
import { t } from '../../../../core/i18n';

const PAGE = 50;
/** The attribute table of one layer: search, filters, sorting and paging are done by the server, so it stays fast on large layers. */
@Component({
  selector: 'app-attribute-table',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './attribute-table.html',
})
export class AttributeTable {
  protected readonly t = t;
  private readonly api = inject(GisService);
  private searchTimer: ReturnType<typeof setTimeout> | undefined;
  private request = 0;

  readonly layer = input.required<GisLayer>();
  readonly selectedId = input<number | null>(null);
  /** A row was chosen: the map goes to the feature and shows its information. */
  readonly picked = output<number>();
  /** The filter changed, and whether the map should show only the matching features. */
  readonly filtered = output<{ filters: RuleCondition[]; onMap: boolean }>();
  readonly closed = output<void>();

  protected readonly formats = EXPORT_FORMATS;
  protected readonly rows = signal<FeatureRow[]>([]);
  protected readonly total = signal(0);
  /** More rows match than were counted (the count of a filter stops at 10,000). */
  protected readonly more = signal(false);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly search = signal('');
  protected readonly filters = signal<RuleCondition[]>([]);
  protected readonly onMap = signal(true);
  protected readonly sort = signal<string | null>(null);
  protected readonly descending = signal(false);
  protected readonly offset = signal(0);
  protected readonly exporting = signal(false);
  protected readonly draft = signal<{ attribute: string; op: RuleOp; value: string }>({
    attribute: '',
    op: 'eq',
    value: '',
  });

  protected readonly columns = computed(() => this.layer().attributes);
  protected readonly from = computed(() => (this.total() === 0 ? 0 : this.offset() + 1));
  protected readonly to = computed(() =>
    this.more() ? this.offset() + this.rows().length : Math.min(this.total(), this.offset() + PAGE),
  );
  protected readonly hasNext = computed(() =>
    this.more() ? this.rows().length === PAGE : this.to() < this.total(),
  );
  protected readonly draftOps = computed(() => {
    const numeric =
      this.columns().find((column) => column.name === this.draft().attribute)?.type === 'number';
    return RULE_OPS.filter((entry) => !entry.numeric || numeric);
  });
  protected readonly draftNeedsValue = computed(
    () => !RULE_OPS.find((entry) => entry.op === this.draft().op)?.noValue,
  );

  constructor() {
    // Another layer: start clean. The same layer sent again (its data changed): reload the page shown, keeping the
    // search, filters, sort and page.
    let shownId: number | null = null;
    effect(() => {
      const layer = this.layer();
      untracked(() => {
        if (layer.id === shownId) return void this.load();
        shownId = layer.id;
        this.search.set('');
        this.filters.set([]);
        this.sort.set(null);
        this.descending.set(false);
        this.offset.set(0);
        this.draft.set({ attribute: layer.attributes[0]?.name ?? '', op: 'eq', value: '' });
        void this.load();
      });
    });
  }

  protected format(value: unknown): string {
    return typeof value === 'number'
      ? formatNumber(value)
      : value === undefined || value === null
        ? ''
        : String(value);
  }

  protected describe(filter: RuleCondition): string {
    const op = RULE_OPS.find((entry) => entry.op === filter.op);
    return `${filter.attribute} ${op?.label ?? filter.op}${op?.noValue ? '' : ` ${String(filter.value)}`}`;
  }

  protected onSearch(term: string): void {
    this.search.set(term);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      this.offset.set(0);
      void this.load();
    }, 300);
  }

  protected sortBy(column: string): void {
    if (this.sort() === column) {
      if (this.descending()) {
        this.sort.set(null);
        this.descending.set(false);
      } else {
        this.descending.set(true);
      }
    } else {
      this.sort.set(column);
      this.descending.set(false);
    }
    this.offset.set(0);
    void this.load();
  }

  protected setDraft(change: Partial<{ attribute: string; op: RuleOp; value: string }>): void {
    this.draft.update((draft) => {
      const next = { ...draft, ...change };
      const numeric =
        this.columns().find((column) => column.name === next.attribute)?.type === 'number';
      return RULE_OPS.find((entry) => entry.op === next.op)?.numeric && !numeric
        ? { ...next, op: 'eq' as RuleOp }
        : next;
    });
  }

  protected addFilter(): void {
    const { attribute, op, value } = this.draft();
    const column = this.columns().find((candidate) => candidate.name === attribute);
    if (!column || (this.draftNeedsValue() && value.trim() === '')) return;
    const typed =
      column.type === 'number' && value.trim() !== '' && Number.isFinite(Number(value))
        ? Number(value)
        : value.trim();
    this.filters.update((filters) => [
      ...filters,
      this.draftNeedsValue() ? { attribute, op, value: typed } : { attribute, op },
    ]);
    this.draft.update((draft) => ({ ...draft, value: '' }));
    this.changed();
  }

  protected removeFilter(index: number): void {
    this.filters.update((filters) => filters.filter((_, at) => at !== index));
    this.changed();
  }

  protected toggleOnMap(on: boolean): void {
    this.onMap.set(on);
    this.filtered.emit({ filters: this.filters(), onMap: on });
  }

  protected page(direction: 1 | -1): void {
    this.offset.update((offset) => Math.max(0, offset + direction * PAGE));
    void this.load();
  }

  protected async download(format: string): Promise<void> {
    if (!format) return;
    this.exporting.set(true);
    this.error.set('');
    try {
      await this.api.export(this.layer().id, format as ExportFormat, {
        search: this.search().trim(),
        filters: this.filters(),
      });
    } catch (error) {
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    } finally {
      this.exporting.set(false);
    }
  }

  private changed(): void {
    this.offset.set(0);
    this.filtered.emit({ filters: this.filters(), onMap: this.onMap() });
    void this.load();
  }

  private async load(): Promise<void> {
    const mine = ++this.request;
    this.loading.set(true);
    this.error.set('');
    try {
      const sort = this.sort();
      const page = await this.api.features(this.layer().id, {
        limit: PAGE,
        offset: this.offset(),
        ...(sort ? { sort, descending: this.descending() } : {}),
        search: this.search().trim(),
        filters: this.filters(),
      });
      if (mine !== this.request) return;
      this.rows.set(page.rows);
      this.total.set(page.total);
      this.more.set(page.more === true);
    } catch (error) {
      if (mine !== this.request) return;
      this.rows.set([]);
      this.total.set(0);
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    } finally {
      if (mine === this.request) this.loading.set(false);
    }
  }
}
