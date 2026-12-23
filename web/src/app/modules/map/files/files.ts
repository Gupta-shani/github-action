import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type ElementRef,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { errorMessage } from '../../../core/api-error';
import { AuthService } from '../../../core/services/auth.service';
import type { PreviewResult } from '../lib/file-preview.types';
import {
  ACCEPT,
  PREVIEW_MAX_BYTES,
  type UploadGroup,
  formatBytes,
  groupFiles,
  readPreview,
} from '../lib/file-reader';
import {
  type Dataset,
  type DatasetFields,
  GisService,
  type HierarchyNode,
  type VillageChoice,
} from '../../../core/services/gis.service';
import { MAP_ENGINE, type MapEngine } from '../../../shared/map/map-engine';
import { FormProblems, type Problem } from '../../../shared/form-problems';
import { t } from '../../../core/i18n';
import { DatasetMap } from '../components/dataset-map/dataset-map';
import { DialogClose } from '../../../shared/components/dialog-close';
import { CheckList } from '../../../shared/components/check-list';
import { ProblemList } from '../../../shared/components/problem-list';
import { Pager } from '../../../shared/components/pager';
import { ServerPaging } from '../../../shared/paging';
import { ListState } from '../../../shared/components/list-state';
import { RowMenu } from '../../../shared/components/row-menu';

/** One file (or one Shapefile's set of files) on its way into the portal. */
interface UploadItem {
  key: number;
  group: UploadGroup;
  /** reading: being read in the browser; ready: shown on the map, waiting for "Save"; then uploading and saved. */
  state: 'reading' | 'ready' | 'problem' | 'uploading' | 'saved';
  preview: PreviewResult | null;
  message: string;
  percent: number;
  name: string;
  zoneCd: number | null;
  nodeCd: number | null;
  villageIds: number[];
  description: string;
}

/** What the edit dialog changes. */
interface EditFields {
  name: string;
  zoneCd: number | null;
  nodeCd: number | null;
  villageIds: number[];
  description: string;
}

/** What a file still needs before it can be saved, box by box (`key` tells the boxes of one file in the list apart). */
const missingFields = (
  fields: { name: string; zoneCd: number | null; nodeCd: number | null; villageIds: number[] },
  id: (box: string) => string,
): Problem[] => {
  const problems: Problem[] = [];
  if (!fields.name.trim())
    problems.push({ id: id('name'), box: 'File name', message: 'Enter a name.' });
  if (fields.zoneCd === null)
    problems.push({ id: id('zone'), box: 'Zone', message: 'Choose a zone.' });
  else if (fields.nodeCd === null)
    problems.push({ id: id('node'), box: 'Scheme', message: 'Choose a scheme.' });
  if (fields.villageIds.length === 0)
    problems.push({ id: id('villages'), box: 'Villages', message: 'Choose at least one village' });
  return problems;
};

const zonesIn = (nodes: HierarchyNode[]): { cd: number; name: string }[] => {
  const zones = new Map<number, { cd: number; name: string }>();
  for (const node of nodes) {
    if (node.level === 2) zones.set(node.cd, { cd: node.cd, name: node.name });
    else if (node.level === 3 && node.parent) zones.set(node.parent.cd, node.parent);
  }
  return [...zones.values()].sort((a, b) => a.name.localeCompare(b.name));
};

/** While the server processes a file the list is asked again: quickly at first (a small file is ready in half a second), then less often. */
const POLL_FIRST_MS = 200;
const POLL_MAX_MS = 1500;

/** GIS files: choose files, see them on the map, save them; replace, describe, download and delete the saved ones. */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-files',
  imports: [
    PageHead,
    ListState,
    RowMenu,
    DatePipe,
    DialogClose,
    DatasetMap,
    CheckList,
    ProblemList,
    Pager,
  ],
  host: { '(document:keydown.escape)': 'mapOf.set(null)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './files.html',
})
export class Files {
  protected readonly t = t;
  private readonly api = inject(GisService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly mapElement = viewChild<ElementRef<HTMLDivElement>>('map');
  private readonly picker = viewChild.required<ElementRef<HTMLInputElement>>('picker');
  private readonly editDialog = viewChild.required<ElementRef<HTMLDialogElement>>('editDialog');
  private readonly deleteDialog = viewChild.required<ElementRef<HTMLDialogElement>>('deleteDialog');
  private readonly createEngine = inject(MAP_ENGINE);
  private engine: MapEngine | undefined;
  private engineFor: HTMLElement | undefined;
  private nextKey = 1;
  private poll: ReturnType<typeof setTimeout> | undefined;
  private pollDelay = POLL_FIRST_MS;
  /** Set when the screen closes: a list that arrives later schedules no further poll. */
  private destroyed = false;

  protected readonly accept = ACCEPT;
  protected readonly formatBytes = formatBytes;
  protected readonly canCreate = computed(() => this.auth.can('gis_file.CREATE'));
  protected readonly datasets = signal<Dataset[] | null>(null);
  protected readonly nodes = signal<HierarchyNode[]>([]);
  /** Every village: a file is placed in one or more of them, whatever its zone. */
  protected readonly villages = signal<VillageChoice[]>([]);
  /** The choices as the picker shows them: "Rampur (Malihabad)". */
  protected readonly villageOptions = computed(() =>
    this.villages().map(({ id, name, tehsilName }) => ({
      id,
      name: tehsilName ? `${name} (${tehsilName})` : name,
    })),
  );
  /** Every zone the person may upload to, and the zone above every project they may upload to. */
  protected readonly zones = computed(() => zonesIn(this.nodes()));
  protected readonly editZones = computed(() => zonesIn(this.editNodes()));
  /** The saved files, or the page to upload new ones: one of the two is shown. */
  protected readonly view = signal<'list' | 'upload'>('list');
  protected readonly items = signal<UploadItem[]>([]);
  protected readonly activeKey = signal<number | null>(null);
  protected readonly dragging = signal(false);
  /** Files whose full village list is shown (the rest show the first three and "+N more"). */
  protected readonly expandedRows = signal<ReadonlySet<number>>(new Set());
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly clicked = signal<{ name: string; value: string }[] | null>(null);
  /** The saved files: a page at a time from the server, searched there. */
  protected readonly paging = new ServerPaging(() => void this.refresh());
  protected readonly zoneFilter = signal<number | null>(null);
  /** The zones the saved files are in. */
  protected readonly listedZones = signal<{ cd: number; name: string }[]>([]);

  /** The file whose map fills the screen; with `download`, to look at its latest data before downloading it. */
  protected readonly mapOf = signal<{ file: Dataset; download: boolean } | null>(null);
  protected readonly editing = signal<Dataset | null>(null);
  protected readonly editFields = signal<EditFields>({
    name: '',
    zoneCd: null,
    nodeCd: null,
    villageIds: [],
    description: '',
  });
  protected readonly editNodes = signal<HierarchyNode[]>([]);
  protected readonly deleting = signal<Dataset | null>(null);
  protected readonly dialogError = signal('');
  /** What the edit dialog still needs; shown under each box and at the top once Save is pressed. */
  protected readonly editProblems = new FormProblems(() =>
    missingFields(this.editFields(), (box) => `edit-${box}`),
  );
  protected readonly busy = signal(false);

  protected readonly active = computed(
    () => this.items().find((item) => item.key === this.activeKey()) ?? null,
  );
  protected readonly pending = computed(() =>
    this.items().filter((item) => item.state !== 'saved'),
  );
  protected readonly savable = computed(() => this.items().filter((item) => this.canSave(item)));

  protected pickZone(zone: number | null): void {
    this.zoneFilter.set(zone);
    this.paging.restart();
  }

  constructor() {
    void this.refresh();
    if (this.canCreate()) {
      void this.api
        .nodes('gis_file.CREATE')
        .then((nodes) => this.nodes.set(nodes))
        .catch(() => undefined);
      void this.loadVillages();
    }
    // The preview map exists only while there is something to preview.
    effect(() => {
      const element = this.mapElement()?.nativeElement;
      if (element === this.engineFor) return;
      this.engine?.destroy();
      this.engine = undefined;
      this.engineFor = element;
      if (!element) return;
      const engine = this.createEngine(element, {
        onPreviewClick: (properties) =>
          this.clicked.set(
            properties &&
              Object.entries(properties)
                .filter(([, value]) => value !== null && value !== '')
                .map(([name, value]) => ({
                  name,
                  value: typeof value === 'object' ? JSON.stringify(value) : String(value),
                })),
          ),
      });
      this.engine = engine;
      void Promise.all([this.api.basemaps(), engine.ready])
        .then(([basemaps]) => {
          if (this.engine !== engine) return;
          engine.setBasemaps(basemaps, null);
          engine.setPreview(this.active()?.preview?.data ?? null);
        })
        .catch(() => undefined);
    });
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      clearTimeout(this.poll);
      this.engine?.destroy();
    });
  }

  // ------------------------------------------------------------------------------------------------- choosing files

  protected browse(): void {
    const input = this.picker().nativeElement;
    input.value = '';
    input.click();
  }

  protected onPicked(input: HTMLInputElement): void {
    this.add([...(input.files ?? [])]);
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragging.set(false);
    this.add([...(event.dataTransfer?.files ?? [])]);
  }

  protected select(item: UploadItem): void {
    this.activeKey.set(item.key);
    this.clicked.set(null);
    this.engine?.setPreview(item.preview?.data ?? null);
  }

  protected patch(key: number, change: Partial<UploadItem>): void {
    this.items.update((items) =>
      items.map((item) => (item.key === key ? { ...item, ...change } : item)),
    );
  }

  protected discard(item: UploadItem): void {
    this.items.update((items) => items.filter((other) => other.key !== item.key));
    if (this.activeKey() === item.key) {
      const next = this.items()[0] ?? null;
      this.activeKey.set(next?.key ?? null);
      this.engine?.setPreview(next?.preview?.data ?? null);
      this.clicked.set(null);
    }
  }

  protected projects(zoneCd: number | null, nodes = this.nodes()): HierarchyNode[] {
    return nodes.filter((node) => node.level === 3 && node.parent?.cd === zoneCd);
  }

  /** What a file being prepared still needs, said beside its Save button. */
  protected missing(item: UploadItem): Problem[] {
    return missingFields(item, (box) => `${box}-${item.key}`);
  }

  protected canSave(item: UploadItem): boolean {
    return item.state === 'ready' && this.missing(item).length === 0;
  }

  protected async saveAll(): Promise<void> {
    for (const item of this.savable()) {
      await this.save(item);
    }
  }

  /** The confirmation: only now does the file leave the browser. */
  protected save(item: UploadItem): Promise<void> {
    if (!this.canSave(item)) return Promise.resolve();
    const packed = item.preview?.packed;
    const file: Blob = packed
      ? new Blob([packed.data], { type: 'application/zip' })
      : item.group.files[0]!;
    const fileName = packed?.name ?? item.group.files[0]!.name;
    const fields: DatasetFields = {
      name: item.name.trim(),
      nodeCd: item.nodeCd ?? 0,
      villageIds: item.villageIds,
      ...(item.description.trim() ? { description: item.description.trim() } : {}),
    };
    this.patch(item.key, { state: 'uploading', percent: 0, message: '' });
    return new Promise((resolve) => {
      this.api.upload(fields, file, fileName).subscribe({
        next: (event) => {
          if (event.kind === 'progress') {
            this.patch(item.key, { percent: event.percent });
          } else {
            this.patch(item.key, {
              state: 'saved',
              percent: 100,
              message: 'Saved. The server is processing the file.',
            });
            void this.refresh();
            // Nothing left to save: back to the list, where the new file shows its progress.
            if (this.pending().length === 0) {
              this.view.set('list');
              this.say('Saved. The server is processing the file.');
            }
          }
        },
        error: (error: unknown) => {
          this.patch(item.key, {
            state: 'ready',
            message: errorMessage(error, 'Your session has ended. Sign in again.'),
          });
          // A chosen village may have been deleted meanwhile: the list is read again, without it.
          void this.loadVillages();
          resolve();
        },
        complete: () => resolve(),
      });
    });
  }

  // ------------------------------------------------------------------------------------------------- saved files

  protected async openEdit(row: Dataset): Promise<void> {
    this.dialogError.set('');
    this.editProblems.reset();
    this.editFields.set({
      name: row.name,
      zoneCd: row.zoneCd,
      nodeCd: row.nodeCd,
      villageIds: row.villages.map((village) => village.id),
      description: row.description ?? '',
    });
    this.editing.set(row);
    this.editDialog().nativeElement.showModal();
    void this.loadVillages();
    // The file may move to any project the person may upload to; its own place is always a choice.
    const nodes = await this.api.nodes('gis_file.CREATE').catch(() => [] as HierarchyNode[]);
    this.editNodes.set(
      nodes.some((node) => node.cd === row.nodeCd) || row.zoneCd === null
        ? nodes
        : [
            {
              cd: row.nodeCd,
              level: 3,
              parent: { cd: row.zoneCd, name: row.zoneName ?? '' },
              name: row.nodeName ?? '',
              path: row.nodeName ?? t('Node {0}', row.nodeCd),
            },
            ...nodes,
          ],
    );
  }

  protected setEdit(change: Partial<EditFields>): void {
    this.editFields.update((fields) => ({ ...fields, ...change }));
  }

  protected async saveEdit(): Promise<void> {
    const row = this.editing();
    const fields = this.editFields();
    const { nodeCd } = fields;
    this.dialogError.set('');
    if (!row || !this.editProblems.check() || nodeCd === null) return;
    await this.act(async () => {
      await this.api.update(row.id, {
        name: fields.name.trim(),
        nodeCd,
        villageIds: fields.villageIds,
        ...(fields.description.trim() ? { description: fields.description.trim() } : {}),
      });
      this.editDialog().nativeElement.close();
      this.say(t('{0} was updated.', fields.name.trim()));
    });
  }

  protected openDelete(row: Dataset): void {
    this.dialogError.set('');
    this.deleting.set(row);
    this.deleteDialog().nativeElement.showModal();
  }

  protected async confirmDelete(): Promise<void> {
    const row = this.deleting();
    if (!row) return;
    await this.act(async () => {
      await this.api.remove(row.id);
      this.deleteDialog().nativeElement.close();
      this.say(t('{0} was deleted.', row.name));
    });
  }

  protected async download(row: Dataset): Promise<void> {
    this.error.set('');
    try {
      await this.api.original(row.id);
    } catch (error) {
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }

  // ------------------------------------------------------------------------------------------------- internals

  private add(files: File[]): void {
    if (files.length === 0) return;
    const groups = groupFiles(files);
    const zones = this.zones();
    const zoneCd = zones.length === 1 ? zones[0]!.cd : null;
    const projects = this.projects(zoneCd);
    const added = groups.map((group): UploadItem => ({
      key: this.nextKey++,
      group,
      state: group.problem ? 'problem' : 'reading',
      preview: null,
      message: group.problem ?? '',
      percent: 0,
      name: group.title,
      zoneCd,
      nodeCd: projects.length === 1 ? projects[0]!.cd : null,
      villageIds: [],
      description: '',
    }));
    this.items.update((items) => [...items.filter((item) => item.state !== 'saved'), ...added]);
    this.view.set('upload');
    this.activeKey.set(added[0]!.key);
    this.clicked.set(null);
    this.engine?.setPreview(null);
    added.filter((item) => item.state === 'reading').forEach((item) => void this.read(item));
  }

  private async read(item: UploadItem): Promise<void> {
    // A single very large file is not drawn first: reading it would exhaust the browser. It is uploaded as it is.
    if (item.group.files.length === 1 && item.group.size > PREVIEW_MAX_BYTES) {
      this.patch(item.key, {
        state: 'ready',
        message: t(
          'This file is {0}: too large to draw before saving. It appears on the map once the server has processed it.',
          formatBytes(item.group.size),
        ),
      });
      return;
    }
    const result = await readPreview(item.group);
    if (!this.items().some((other) => other.key === item.key)) return;
    if (!result.ok) {
      this.patch(item.key, { state: 'problem', message: result.message });
      return;
    }
    this.patch(item.key, { state: 'ready', preview: result });
    if (this.activeKey() === item.key) {
      this.engine?.setPreview(result.data);
    }
  }

  /**
   * The villages to choose from. A village deleted meanwhile (on the Villages screen, by someone else) is no choice any
   * more: it is taken off the files being prepared and the file being edited, instead of being sent and refused.
   */
  private async loadVillages(): Promise<void> {
    try {
      const villages = await this.api.villageChoices();
      const offered = new Set(villages.map((village) => village.id));
      const keep = (ids: number[]) => ids.filter((id) => offered.has(id));
      this.villages.set(villages);
      this.items.update((items) =>
        items.map((item) =>
          keep(item.villageIds).length === item.villageIds.length
            ? item
            : { ...item, villageIds: keep(item.villageIds) },
        ),
      );
      this.editFields.update((fields) => ({ ...fields, villageIds: keep(fields.villageIds) }));
    } catch (error) {
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }

  private async act(work: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.dialogError.set('');
    try {
      await work();
      await this.refresh();
    } catch (error) {
      this.dialogError.set(errorMessage(error, 'Your session has ended. Sign in again.'));
      if (this.editing()) void this.loadVillages();
    } finally {
      this.busy.set(false);
    }
  }

  /**
   * Loads the page of the list on view (only the answer of the latest load is shown), and keeps loading it while the server
   * is still processing one of its files. The zones of the filter come along, as a new file can bring a new zone.
   */
  private async refresh(): Promise<void> {
    clearTimeout(this.poll);
    const call = this.paging.begin();
    const zone = this.zoneFilter();
    try {
      const [{ rows, total }, zones] = await Promise.all([
        this.api.searchDatasets({ ...this.paging.query(), ...(zone ? { zoneCd: zone } : {}) }),
        this.api.datasetZones(),
      ]);
      if (this.destroyed || !this.paging.latest(call) || this.paging.settle(total)) return;
      this.datasets.set(rows);
      this.listedZones.set(zones);
      this.error.set('');
      if (rows.some((row) => row.status === 'PROCESSING')) {
        this.poll = setTimeout(() => void this.refresh(), this.pollDelay);
        this.pollDelay = Math.min(POLL_MAX_MS, Math.round(this.pollDelay * 1.25));
      } else {
        this.pollDelay = POLL_FIRST_MS;
      }
    } catch (error) {
      if (!this.paging.latest(call)) return;
      this.datasets.update((rows) => rows ?? []);
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }

  private say(message: string): void {
    this.notice.set(message);
    setTimeout(() => this.notice() === message && this.notice.set(''), 6000);
  }

  protected toggleRow(id: number): void {
    this.expandedRows.update((rows) => {
      const next = new Set(rows);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }
}
