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
import { type Basemap, type BasemapFields, GisService } from '../../../core/services/gis.service';
import { MAP_ENGINE, type MapEngine } from '../../../shared/map/map-engine';
import { SAMPLE_PLACE, tryTile } from '../lib/tile-check';
import { FormProblems, type Problem } from '../../../shared/form-problems';
import { t } from '../../../core/i18n';
import { DialogClose } from '../../../shared/components/dialog-close';
import { ProblemList } from '../../../shared/components/problem-list';
import { Pager } from '../../../shared/components/pager';
import { ServerPaging } from '../../../shared/paging';
import { ListState } from '../../../shared/components/list-state';
import { RowMenu } from '../../../shared/components/row-menu';

type Draft = Omit<Basemap, 'id' | 'overlayUrl' | 'encoding'> & {
  overlayUrl: string;
  encoding: 'terrarium' | 'mapbox';
};

const KINDS: { value: Basemap['kind']; label: string; hint: string; example: string }[] = [
  {
    value: 'XYZ',
    label: 'Map tiles (XYZ / WMTS)',
    hint: 'The address has {z}, {x} and {y} where the tile numbers go.',
    example: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  },
  {
    value: 'TERRAIN',
    label: 'Elevation tiles (3D relief)',
    hint: 'Elevation encoded in images, with {z}, {x} and {y}. Used by the 3D view; it is not a basemap people choose.',
    example: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
  },
];
const CATEGORIES: { value: Basemap['category']; label: string }[] = [
  { value: 'STREET', label: 'Streets' },
  { value: 'SATELLITE', label: 'Satellite' },
  { value: 'TERRAIN', label: 'Terrain' },
  { value: 'OTHER', label: 'Other' },
];

const blank = (sortOrder: number): Draft => ({
  code: '',
  name: '',
  kind: 'XYZ',
  url: '',
  overlayUrl: '',
  attribution: '',
  category: 'STREET',
  tileSize: 256,
  maxZoom: 19,
  encoding: 'terrarium',
  isDefault: false,
  isActive: true,
  sortOrder,
});

const fields = (draft: Draft): BasemapFields => {
  const { overlayUrl, encoding, ...rest } = draft;
  return {
    ...rest,
    code: draft.code.trim(),
    name: draft.name.trim(),
    url: draft.url.trim(),
    attribution: draft.attribution.trim(),
    ...(draft.kind === 'XYZ' && overlayUrl.trim() ? { overlayUrl: overlayUrl.trim() } : {}),
    ...(draft.kind === 'TERRAIN' ? { encoding } : {}),
  };
};

/**
 * The code of a new basemap, made from its name: lower case, digits and underscores, starting with a letter, not
 * already taken (State imagery → state_imagery, then state_imagery_2). A name without Latin letters gets map_….
 */
export function codeFor(name: string, taken: string[]): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 30);
  const base = /^[a-z][a-z0-9_]+$/.test(slug) ? slug : `map_${slug || 'basemap'}`.slice(0, 34);
  let code = base;
  for (let n = 2; taken.includes(code); n++) code = `${base}_${n}`;
  return code;
}

/** The group of a new basemap: imagery (satellite, aerial, drone) by its name or address, otherwise a street map. */
export function categoryFor(name: string, url: string): Basemap['category'] {
  return /satellite|imagery|aerial|drone|ortho/i.test(`${name} ${url}`) ? 'SATELLITE' : 'STREET';
}

/**
 * The background maps the map offers: street maps and satellite imagery, always as map tiles (XYZ / WMTS), and the
 * elevation tiles of the 3D view. A new basemap is always map tiles; an existing one keeps its kind. An address can be tried on a map before it is saved.
 */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-basemaps',
  imports: [PageHead, ListState, RowMenu, DialogClose, ProblemList, Pager],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './basemaps.html',
})
export class Basemaps {
  protected readonly t = t;
  private readonly api = inject(GisService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly formDialog = viewChild.required<ElementRef<HTMLDialogElement>>('formDialog');
  private readonly deleteDialog = viewChild.required<ElementRef<HTMLDialogElement>>('deleteDialog');
  private readonly mapElement = viewChild<ElementRef<HTMLDivElement>>('map');
  private readonly createEngine = inject(MAP_ENGINE);
  private engine: MapEngine | undefined;
  private engineFor: HTMLElement | undefined;

  protected readonly rows = signal<Basemap[] | null>(null);
  /** Every basemap, a page at a time from the server, searched there. */
  protected readonly paging = new ServerPaging(() => void this.load());
  /** The codes in use and the highest order: a new basemap's code must be new, its order comes after the rest. */
  private readonly taken = signal<{ codes: string[]; maxOrder: number }>({
    codes: [],
    maxOrder: 0,
  });
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly busy = signal(false);
  /** Save is trying the address for a real tile first. */
  protected readonly checking = signal(false);
  /** The basemap being changed, 'new' for the form of a new one, or null when the form is closed. */
  protected readonly editing = signal<Basemap | 'new' | null>(null);
  protected readonly draft = signal<Draft>(blank(0));
  protected readonly formError = signal('');
  protected readonly deleting = signal<Basemap | null>(null);
  /** What the trial map shows: the draft as it was when "Try it on the map" was last pressed. */
  protected readonly tried = signal<Draft | null>(null);

  protected readonly kind = computed(() => KINDS.find((kind) => kind.value === this.draft().kind)!);
  /** What is wrong with the form, found as the person types; shown under each box and at the top once Save is pressed. */
  protected readonly problems = new FormProblems(() => this.check(this.draft()));

  constructor() {
    void this.load();
    // The trial map lives while the form is open.
    effect(() => {
      const element = this.mapElement()?.nativeElement;
      if (element === this.engineFor) return;
      this.engine?.destroy();
      this.engine = undefined;
      this.engineFor = element;
      if (!element) return;
      const engine = this.createEngine(element, {
        view: { center: SAMPLE_PLACE, zoom: 10 },
      });
      this.engine = engine;
      void engine.ready.then(() => this.engine === engine && this.show());
    });
    this.destroyRef.onDestroy(() => this.engine?.destroy());
  }

  protected kindLabel(kind: Basemap['kind']): string {
    return KINDS.find((entry) => entry.value === kind)?.label ?? kind;
  }

  protected categoryLabel(category: Basemap['category']): string {
    return CATEGORIES.find((entry) => entry.value === category)?.label ?? category;
  }

  protected open(row: Basemap | 'new'): void {
    this.formError.set('');
    this.problems.reset();
    this.tried.set(null);
    if (row === 'new') {
      this.draft.set(blank(this.taken().maxOrder + 10));
    } else {
      const { id: _id, overlayUrl, encoding, ...rest } = row;
      this.draft.set({ ...rest, overlayUrl: overlayUrl ?? '', encoding: encoding ?? 'terrarium' });
      if (row.kind !== 'TERRAIN') this.tried.set(this.draft());
    }
    this.editing.set(row);
    this.formDialog().nativeElement.showModal();
  }

  protected set(change: Partial<Draft>): void {
    this.draft.update((draft) => {
      const next = { ...draft, ...change };
      // Elevation tiles are not a choice on the map, so they cannot be the default one.
      return next.kind === 'TERRAIN'
        ? { ...next, isDefault: false, category: 'TERRAIN' as const }
        : next;
    });
  }

  protected useExample(): void {
    this.set({ url: this.kind().example });
  }

  /** Only the addresses need to be right to try them. */
  protected tryIt(): void {
    this.formError.set('');
    if (this.problems.check(['bm-url', 'bm-overlay'])) {
      this.tried.set(this.draft());
      this.show();
    }
  }

  protected async save(): Promise<void> {
    this.formError.set('');
    if (!this.problems.check()) return;
    const problem = await this.reach(this.draft());
    if (problem) {
      this.formError.set(problem);
      return;
    }
    const editing = this.editing();
    if (editing === 'new') {
      const taken = this.taken().codes;
      const { name, url } = this.draft();
      this.set({ code: codeFor(name, taken), category: categoryFor(name, url) });
    }
    await this.act(
      async () => {
        await this.api.saveBasemap(
          editing === 'new' || editing === null ? null : editing.id,
          fields(this.draft()),
        );
        this.formDialog().nativeElement.close();
        this.say(t('{0} was saved.', this.draft().name.trim()));
      },
      (message) => this.formError.set(message),
    );
  }

  /** Switches a basemap on or off, or makes it the one the map opens with. */
  protected change(
    row: Basemap,
    change: Partial<Pick<Basemap, 'isActive' | 'isDefault'>>,
  ): Promise<void> {
    const { id, overlayUrl, encoding, ...rest } = row;
    const draft: Draft = {
      ...rest,
      overlayUrl: overlayUrl ?? '',
      encoding: encoding ?? 'terrarium',
      ...change,
    };
    return this.act(
      async () => {
        await this.api.saveBasemap(id, fields(draft));
        this.say(
          change.isDefault
            ? t('The map now opens with {0}.', row.name)
            : t(change.isActive ? '{0} was switched on.' : '{0} was switched off.', row.name),
        );
      },
      (message) => this.error.set(message),
    );
  }

  protected openDelete(row: Basemap): void {
    this.formError.set('');
    this.deleting.set(row);
    this.deleteDialog().nativeElement.showModal();
  }

  protected async confirmDelete(): Promise<void> {
    const row = this.deleting();
    if (!row) return;
    await this.act(
      async () => {
        await this.api.removeBasemap(row.id);
        this.deleteDialog().nativeElement.close();
        this.say(t('{0} was removed.', row.name));
      },
      (message) => this.formError.set(message),
    );
  }

  /** What is wrong with the form, in the user's words, box by box. The API checks the same again. */
  private check(draft: Draft): Problem[] {
    const address = (url: string, what: string): string => {
      if (!/^https:\/\/\S+$/.test(url.trim()))
        return t('{0} must start with https://', t.any(what));
      const missing = ['{z}', '{x}', '{y}'].filter((part) => !url.includes(part));
      return missing.length > 0 ? t('{0} must contain {1}', t.any(what), missing.join(', ')) : '';
    };
    const problems: Problem[] = [];
    const url = address(draft.url, 'The address');
    if (url) problems.push({ id: 'bm-url', box: 'Address', message: url });
    const overlay =
      draft.kind === 'XYZ' && draft.overlayUrl.trim()
        ? address(draft.overlayUrl, 'The labels address')
        : '';
    if (overlay)
      problems.push({ id: 'bm-overlay', box: 'Labels drawn over it (optional)', message: overlay });
    if (!draft.name.trim())
      problems.push({ id: 'bm-name', box: 'Name people see', message: 'Enter a name' });
    if (!draft.attribution.trim())
      problems.push({
        id: 'bm-attribution',
        box: 'Credit line shown on the map',
        message: 'Enter the credit line the provider asks for (it is shown on the map)',
      });
    return problems;
  }

  /**
   * The main address is asked, at the middle of the trial map, how deep it really has pictures and how big its tiles
   * are; both are saved from that, so the map is sharp as deep as the service goes and never shows its "no data"
   * tiles. A labels address that is new or changed is checked too. '' when all answer, else what is wrong.
   */
  private async reach(draft: Draft): Promise<string> {
    const editing = this.editing();
    const savedOverlay = editing === 'new' || editing === null ? null : editing.overlayUrl;
    const overlay = draft.kind === 'XYZ' ? draft.overlayUrl.trim() : '';
    this.checking.set(true);
    this.busy.set(true);
    this.formError.set('');
    try {
      const main = await tryTile(draft.url.trim(), this.center(), 'The address');
      if (main.problem) return main.problem;
      this.set({ maxZoom: Math.max(1, main.maxZoom!), tileSize: main.tileSize! });
      if (overlay && overlay !== savedOverlay) {
        return (await tryTile(overlay, this.center(), 'The labels address')).problem;
      }
      return '';
    } finally {
      this.checking.set(false);
      this.busy.set(false);
    }
  }

  /** The middle of the trial map (Lucknow until it is moved). */
  private center(): [number, number] {
    const center = this.engine?.map.getCenter();
    return center ? [Number(center.lng), Number(center.lat)] : SAMPLE_PLACE;
  }

  private show(): void {
    const tried = this.tried();
    this.engine?.tryBasemap(
      tried && tried.kind !== 'TERRAIN'
        ? {
            ...tried,
            overlayUrl:
              tried.kind === 'XYZ' && tried.overlayUrl.trim() ? tried.overlayUrl.trim() : null,
            url: tried.url.trim(),
          }
        : null,
    );
  }

  private async act(work: () => Promise<void>, onError: (message: string) => void): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    this.formError.set('');
    try {
      await work();
      await this.load();
    } catch (error) {
      onError(errorMessage(error, 'Your session has ended. Sign in again.'));
    } finally {
      this.busy.set(false);
    }
  }

  /** The page on view (only the answer of the latest load is shown), with the codes in use and the highest order. */
  private async load(): Promise<void> {
    const call = this.paging.begin();
    try {
      const [{ rows, total }, taken] = await Promise.all([
        this.api.allBasemaps(this.paging.query()),
        this.api.basemapsTaken(),
      ]);
      if (!this.paging.latest(call) || this.paging.settle(total)) return;
      this.rows.set(rows);
      this.taken.set(taken);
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
