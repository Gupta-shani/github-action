import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  type ElementRef,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { t } from '../../core/i18n';

export interface CheckOption {
  id: number;
  name: string;
}

const GAP = 6;
const MAX_LIST = 320;
let counter = 0;

/**
 * Several choices out of a long list, as a dropdown: closed it looks like the other selects and names what is chosen;
 * open it is a search box over a list of checkboxes, each shown with its number, and it stays open while several are
 * ticked. It is a popover, so it sits above everything (inside a dialog too) and an outside click or Escape closes it.
 */
@Component({
  selector: 'app-check-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Its width comes from the form around it, never from the names chosen: a long choice is cut with "…" (the full text
  // is in the tooltip), instead of pushing the field past the edge of its card.
  host: { class: 'block w-full min-w-0 [contain:inline-size]' },
  template: `
    <button
      #trigger
      type="button"
      class="select-trigger"
      [attr.popovertarget]="panelId"
      [attr.aria-labelledby]="labelledBy() + ' ' + panelId + '-value'"
      [attr.aria-expanded]="open()"
      [attr.aria-controls]="panelId"
      [title]="summary()"
    >
      <span
        [id]="panelId + '-value'"
        class="min-w-0 flex-1 truncate text-left"
        [class.text-muted]="current().length === 0"
        >{{ summary() || t('Choose…') }}</span
      >
      @if (current().length > 1) {
        <span
          class="rounded-full bg-tint px-2 text-xs font-semibold text-accent-ink tabular-nums"
          >{{ current().length }}</span
        >
      }
    </button>
    <div
      #panel
      popover
      class="select-search m-0"
      role="group"
      [id]="panelId"
      [attr.aria-labelledby]="labelledBy()"
      (beforetoggle)="beforeToggle($any($event).newState === 'open')"
      (toggle)="toggled($any($event).newState === 'open')"
    >
      <input
        #search
        type="search"
        class="select-search-input"
        autocomplete="off"
        [name]="panelId + '-search'"
        [placeholder]="t('Search by name or number')"
        [attr.aria-label]="t('Search by name or number')"
        (input)="term.set($any($event.target).value)"
      />
      <ul #list>
        @for (option of shown(); track option.id) {
          <li class="!p-0">
            <label class="flex flex-1 cursor-pointer items-center gap-2.5 px-3 py-2.5">
              <input
                type="checkbox"
                class="size-4 flex-none accent-accent"
                [name]="panelId + '-' + option.id"
                [checked]="chosen().has(option.id)"
                (change)="toggle(option.id, $any($event.target).checked)"
              />
              <span class="min-w-0 flex-1 truncate">{{ option.name }}</span>
              <span class="text-xs text-muted tabular-nums">#{{ option.id }}</span>
            </label>
          </li>
        } @empty {
          <li class="select-search-empty">
            {{ options().length > 0 ? t('Nothing matches.') : t.any(emptyText()) }}
          </li>
        }
      </ul>
      <p class="px-3 pb-1 text-xs text-muted" aria-live="polite">
        {{ t('{0} selected', current().length) }}
      </p>
    </div>
  `,
})
export class CheckList {
  protected readonly t = t;
  readonly options = input.required<CheckOption[]>();
  readonly selected = input.required<number[]>();
  /** The id of the label that names the list. */
  readonly labelledBy = input.required<string>();
  /** Shown when there is nothing to choose from. */
  readonly emptyText = input('');
  readonly selectedChange = output<number[]>();

  protected readonly panelId = `check-list-${++counter}`;
  private readonly trigger = viewChild.required<ElementRef<HTMLButtonElement>>('trigger');
  private readonly panel = viewChild.required<ElementRef<HTMLElement>>('panel');
  private readonly search = viewChild.required<ElementRef<HTMLInputElement>>('search');
  private readonly list = viewChild.required<ElementRef<HTMLElement>>('list');

  protected readonly open = signal(false);
  protected readonly term = signal('');
  /** The choices as ticked here: follows `selected`, and is ahead of it until the parent has taken a change in. */
  protected readonly current = linkedSignal(() => this.selected());
  protected readonly chosen = computed(() => new Set(this.current()));
  /** The chosen names, in the order of the list. */
  protected readonly summary = computed(() =>
    this.options()
      .filter((option) => this.chosen().has(option.id))
      .map((option) => option.name)
      .join(', '),
  );
  protected readonly shown = computed(() => {
    const term = this.term().trim().toLowerCase();
    return term
      ? this.options().filter(
          (option) =>
            option.name.toLowerCase().includes(term) ||
            String(option.id) === term.replace(/^#/, ''),
        )
      : this.options();
  });

  /** The list follows the button while the page or a dialog scrolls under it. */
  private readonly follow = (): void => this.place();

  constructor() {
    inject(DestroyRef).onDestroy(() => this.unfollow());
  }

  protected toggle(id: number, on: boolean): void {
    const rest = this.current().filter((other) => other !== id);
    this.current.set(on ? [...rest, id] : rest);
    this.selectedChange.emit(this.current());
  }

  protected beforeToggle(opening: boolean): void {
    if (opening) {
      this.place();
    }
  }

  protected toggled(opened: boolean): void {
    this.open.set(opened);
    if (opened) {
      this.search().nativeElement.focus();
      document.addEventListener('scroll', this.follow, true);
      window.addEventListener('resize', this.follow);
    } else {
      this.unfollow();
      this.term.set('');
      this.search().nativeElement.value = '';
    }
  }

  private unfollow(): void {
    document.removeEventListener('scroll', this.follow, true);
    window.removeEventListener('resize', this.follow);
  }

  /** Below the button and as wide as it is; above it when there is more room there. */
  private place(): void {
    const rect = this.trigger().nativeElement.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom - GAP - 16;
    const above = rect.top - GAP - 16;
    const up = below < 260 && above > below;
    const { style } = this.panel().nativeElement;
    style.position = 'fixed';
    style.width = `${rect.width}px`;
    style.left = `${rect.left}px`;
    style.top = up ? 'auto' : `${rect.bottom + GAP}px`;
    style.bottom = up ? `${window.innerHeight - rect.top + GAP}px` : 'auto';
    style.right = 'auto';
    this.list().nativeElement.style.maxHeight = `${Math.max(Math.min(MAX_LIST, (up ? above : below) - 90), 120)}px`;
  }
}
