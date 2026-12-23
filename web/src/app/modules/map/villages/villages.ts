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
import { t } from '../../../core/i18n';
import { AuthService } from '../../../core/services/auth.service';
import { DialogClose } from '../../../shared/components/dialog-close';
import { ProblemList } from '../../../shared/components/problem-list';
import { Pager } from '../../../shared/components/pager';
import { ServerPaging } from '../../../shared/paging';
import type { PreviewResult } from '../lib/file-preview.types';
import { ACCEPT, type UploadGroup, formatBytes, groupFiles, readPreview } from '../lib/file-reader';
import { FormProblems, type Problem } from '../../../shared/form-problems';
import { type EngineLayer, MAP_ENGINE, type MapEngine } from '../../../shared/map/map-engine';
import { GisService, type Tehsil, type Village } from '../../../core/services/gis.service';
import { ListState } from '../../../shared/components/list-state';

interface Draft {
  tehsilCode: string;
  name: string;
  description: string;
}

/** The village's file chosen in the form, read in the browser to be shown before it is saved. */
interface Chosen {
  group: UploadGroup;
  preview: PreviewResult | null;
  problem: string;
}

/**
 * Villages: each has its own number and its file, kept exactly as uploaded (shown, surveyed and exported with the schemes
 * whose files lie in the village). Nothing is worked out from the file. GIS files are placed in villages.
 */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-villages',
  imports: [PageHead, ListState, DatePipe, DialogClose, ProblemList, Pager],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './villages.html',
})
export class Villages {
  protected readonly t = t;
  private readonly api = inject(GisService);
  private readonly auth = inject(AuthService);
  private readonly formDialog = viewChild.required<ElementRef<HTMLDialogElement>>('formDialog');
  private readonly deleteDialog = viewChild.required<ElementRef<HTMLDialogElement>>('deleteDialog');
  private readonly picker = viewChild.required<ElementRef<HTMLInputElement>>('picker');
  private readonly mapElement = viewChild<ElementRef<HTMLDivElement>>('map');
  private readonly createEngine = inject(MAP_ENGINE);
  private engine: MapEngine | undefined;
  private engineFor: HTMLElement | undefined;

  protected readonly accept = ACCEPT;
  protected readonly formatBytes = formatBytes;
  protected readonly canCreate = computed(() => this.auth.can('gis_village.CREATE'));
  protected readonly canUpdate = computed(() => this.auth.can('gis_village.UPDATE'));
  protected readonly canDelete = computed(() => this.auth.can('gis_village.DELETE'));
  protected readonly rows = signal<Village[] | null>(null);
  /** The villages: a page at a time from the server, searched there. */
  protected readonly paging = new ServerPaging(() => void this.load());
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly busy = signal(false);

  /** The form: a new village, or one shown (read only) or edited. Null while it is closed. */
  protected readonly form = signal<{
    mode: 'new' | 'view' | 'edit';
    village: Village | null;
  } | null>(null);
  protected readonly draft = signal<Draft>({ tehsilCode: '', name: '', description: '' });
  /** The tehsils of the master data, asked for when a village is added or edited. */
  protected readonly tehsils = signal<Tehsil[]>([]);
  protected readonly chosen = signal<Chosen | null>(null);
  protected readonly reading = signal(false);
  protected readonly formError = signal('');
  /** What is missing in the form; shown under each box and at the top once Save is pressed. */
  protected readonly problems = new FormProblems(() => {
    const form = this.form();
    const draft = this.draft();
    const chosen = this.chosen();
    const problems: Problem[] = [];
    if (!form || form.mode === 'view') return problems;
    if (!draft.tehsilCode)
      problems.push({
        id: 'village-tehsil',
        box: 'Tehsil',
        message: 'Choose the tehsil of the village',
      });
    if (!draft.name.trim())
      problems.push({ id: 'village-name', box: 'Name', message: 'Enter the name of the village' });
    if (chosen && !chosen.preview)
      problems.push({
        id: 'village-file',
        box: 'Village file',
        message: chosen.problem || 'The file is still being read',
      });
    else if (form.mode === 'new' && !chosen)
      problems.push({
        id: 'village-file',
        box: 'Village file',
        message: 'Choose the file of the village',
      });
    return problems;
  });
  protected readonly deleting = signal<Village | null>(null);

  constructor() {
    void this.load();
    // The map of the form lives while the form is open.
    effect(() => {
      const element = this.mapElement()?.nativeElement;
      if (element === this.engineFor) return;
      this.engine?.destroy();
      this.engine = undefined;
      this.engineFor = element;
      if (!element) return;
      const engine = this.createEngine(element, {});
      this.engine = engine;
      void Promise.all([this.api.basemaps(), engine.ready])
        .then(([basemaps]) => {
          if (this.engine !== engine) return;
          engine.setBasemaps(basemaps, null);
          void this.show();
        })
        .catch(() => undefined);
    });
    inject(DestroyRef).onDestroy(() => this.engine?.destroy());
  }

  protected open(mode: 'new' | 'view' | 'edit', village: Village | null = null): void {
    this.formError.set('');
    this.problems.reset();
    this.chosen.set(null);
    this.draft.set({
      tehsilCode: village?.tehsilCode ?? '',
      name: village?.name ?? '',
      description: village?.description ?? '',
    });
    this.form.set({ mode, village });
    this.formDialog().nativeElement.showModal();
    if (mode !== 'view') void this.loadTehsils();
    void this.show();
  }

  protected setDraft(change: Partial<Draft>): void {
    this.draft.update((draft) => ({ ...draft, ...change }));
  }

  protected browse(): void {
    const input = this.picker().nativeElement;
    input.value = '';
    input.click();
  }

  /** One boundary file (or the parts of one Shapefile): it is read and drawn at once, and saved with the form. */
  protected async onPicked(files: File[]): Promise<void> {
    if (files.length === 0) return;
    this.formError.set('');
    const groups = groupFiles(files);
    if (groups.length !== 1) {
      this.formError.set('Choose one boundary file, or the parts of one Shapefile');
      return;
    }
    const group = groups[0]!;
    this.chosen.set({ group, preview: null, problem: group.problem ?? '' });
    if (group.problem) return;
    this.reading.set(true);
    const result = await readPreview(group);
    this.reading.set(false);
    if (this.chosen()?.group !== group) return;
    this.chosen.set(
      result.ok
        ? { group, preview: result, problem: '' }
        : { group, preview: null, problem: result.message },
    );
    void this.show();
  }

  protected async save(): Promise<void> {
    const form = this.form();
    const draft = this.draft();
    const chosen = this.chosen();
    if (!form || form.mode === 'view') return;
    this.formError.set('');
    if (!this.problems.check()) return;
    const packed = chosen?.preview?.packed;
    const file = chosen
      ? packed
        ? { data: new Blob([packed.data], { type: 'application/zip' }), name: packed.name }
        : { data: chosen.group.files[0]!, name: chosen.group.files[0]!.name }
      : null;
    await this.act(async () => {
      await this.api.saveVillage(
        form.village?.id ?? null,
        {
          tehsilCode: draft.tehsilCode,
          name: draft.name.trim(),
          description: draft.description.trim(),
        },
        file,
      );
      this.formDialog().nativeElement.close();
      this.say(t('{0} was saved.', draft.name.trim()));
    });
  }

  /** GIS files of schemes that lie in the village (its own file not counted): they keep it from being deleted. */
  protected otherFiles(row: Village): number {
    return row.fileCount - (row.ownFileId === null ? 0 : 1);
  }

  /** A village made before files were kept gets its whole file from the GIS file with the same bytes. */
  protected async restore(row: Village): Promise<void> {
    await this.act(async () => {
      await this.api.restoreVillageFile(row.id);
      this.say(t('The whole file of {0} is being read.', row.name));
    });
  }

  protected openDelete(row: Village): void {
    this.formError.set('');
    this.deleting.set(row);
    this.deleteDialog().nativeElement.showModal();
  }

  protected async confirmDelete(): Promise<void> {
    const row = this.deleting();
    if (!row) return;
    await this.act(async () => {
      await this.api.removeVillage(row.id);
      this.deleteDialog().nativeElement.close();
      this.say(t('{0} was deleted.', row.name));
    });
  }

  protected edit(village: Village | null): void {
    this.form.set({ mode: 'edit', village });
    void this.loadTehsils();
  }

  private async loadTehsils(): Promise<void> {
    try {
      this.tehsils.set(await this.api.tehsils());
    } catch (error) {
      this.formError.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }

  /** The map of the form: the file just chosen, else the village's file as it was uploaded (every layer). */
  private async show(): Promise<void> {
    const engine = this.engine;
    const preview = this.chosen()?.preview;
    if (!engine) return;
    engine.setLayers([]);
    if (preview) {
      engine.setPreview(preview.data);
      return;
    }
    const village = this.form()?.village;
    engine.setPreview(null);
    if (!village || village.ownFileId === null || village.ownFileStatus !== 'READY') return;
    const still = () =>
      this.engine === engine && this.form()?.village === village && !this.chosen()?.preview;
    try {
      const layers = await this.api.layers();
      if (!still()) return;
      const own = layers.filter((layer) => layer.datasetId === village.ownFileId);
      if (own.length === 0) return;
      engine.setLayers(
        own.map((layer, index): EngineLayer => ({
          id: layer.id,
          geometryType: layer.geometryType,
          style: layer.style,
          attributes: layer.attributes,
          version: layer.version,
          bbox: layer.bbox,
          zOrder: own.length - index,
          visible: true,
          opacity: 1,
        })),
      );
      if (village.bbox) engine.fit(village.bbox, { animate: false });
    } catch (error) {
      this.formError.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }

  private async act(work: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.formError.set('');
    try {
      await work();
      await this.load();
    } catch (error) {
      this.formError.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    } finally {
      this.busy.set(false);
    }
  }

  /** The page of villages on view; only the answer of the latest load is shown. */
  private async load(): Promise<void> {
    const call = this.paging.begin();
    try {
      const { rows, total } = await this.api.villages(this.paging.query());
      if (!this.paging.latest(call) || this.paging.settle(total)) return;
      this.rows.set(rows);
      this.error.set('');
    } catch (error) {
      if (!this.paging.latest(call)) return;
      this.rows.update((rows) => rows ?? []);
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }

  private say(message: string): void {
    this.notice.set(message);
    setTimeout(() => this.notice() === message && this.notice.set(''), 6000);
  }
}
