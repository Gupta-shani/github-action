import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { t } from '../../../../core/i18n';
import type { NodeEntry } from '../../services/hierarchy.service';

/**
 * Chooses a node of the hierarchy one level at a time: a node of level 1, then "next level" for a node under it, and so on up
 * to `maxLevel`. The result is the deepest node chosen (a row left empty adds nothing); "previous level" drops the last row.
 * The path chosen so far is shown above the rows.
 */
@Component({
  selector: 'app-node-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex flex-col gap-3">
      <div class="rounded-[10px] bg-surface-2 px-4 py-3" role="status">
        <span class="block text-xs text-muted">{{ t('Current node path:') }}</span>
        <span class="text-[0.9375rem] font-semibold">{{ path() || t('Nothing selected') }}</span>
      </div>
      @for (row of rows(); track $index; let i = $index; let last = $last) {
        <div class="flex flex-wrap items-center gap-2.5">
          <span
            class="w-24 shrink-0 rounded-lg bg-tint px-3 py-2.5 text-center text-sm font-bold text-accent-ink"
            >{{ levelNames()[i] || t('Level {0}', i + 1) }}</span
          >
          <select
            class="min-w-0 flex-[1_1_14rem]"
            [id]="idPrefix() + '-level-' + (i + 1)"
            [attr.aria-label]="levelNames()[i] || t('Node of level {0}', i + 1)"
            [disabled]="!last"
            #choice
            (change)="choose(i, choice.value)"
          >
            <option value="" [selected]="!row.selected">
              {{ i === 0 ? (emptyLabel() ?? t('Select node')) : t('Select node') }}
            </option>
            @for (option of row.options; track option.cd) {
              <option [value]="option.cd" [selected]="option.cd === row.selected?.cd">
                {{ option.name }}
              </option>
            }
          </select>
          @if (last) {
            <span class="flex gap-2">
              @if (i + 1 < maxLevel()) {
                <button
                  type="button"
                  class="btn-primary flex !size-12 items-center justify-center !p-0"
                  [attr.aria-label]="t('Next level')"
                  [title]="t('Next level')"
                  [disabled]="!canGoDown()"
                  (click)="goDown()"
                >
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M12 5v14M5 12l7 7 7-7" />
                  </svg>
                </button>
              }
              @if (i > 0) {
                <button
                  type="button"
                  class="btn-danger flex !size-12 items-center justify-center !p-0"
                  [attr.aria-label]="t('Previous level')"
                  [title]="t('Previous level')"
                  (click)="goUp()"
                >
                  <svg
                    width="20"
                    height="20"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M12 19V5M5 12l7-7 7 7" />
                  </svg>
                </button>
              }
            </span>
          }
        </div>
      }
    </div>
  `,
})
export class NodePicker {
  protected readonly t = t;
  /** The nodes that can be chosen, each with the node it is under. */
  readonly nodes = input.required<NodeEntry[]>();
  readonly maxLevel = input(3);
  /** What to call each level, e.g. Authority, Zone, Project. A level without a name is called "Level n". */
  readonly levelNames = input<string[]>([]);
  /** What an empty first row means, for example "All" for a filter. */
  readonly emptyLabel = input<string | null>(null);
  /** Keeps the ids of two pickers on one page apart. */
  readonly idPrefix = input('node');
  /** The deepest node chosen, or null when nothing is chosen. */
  readonly chosen = output<NodeEntry | null>();

  /** The node chosen in each row so far. */
  private readonly selected = signal<(NodeEntry | null)[]>([null]);

  protected readonly rows = computed(() =>
    this.selected().map((node, index) => ({
      selected: node,
      options: this.childrenOf(index === 0 ? null : (this.selected()[index - 1]?.cd ?? null)),
    })),
  );
  protected readonly path = computed(() =>
    this.selected()
      .flatMap((node) => (node ? [node.name] : []))
      .join(' › '),
  );
  protected readonly canGoDown = computed(() => {
    const last = this.selected().at(-1);
    return !!last && this.childrenOf(last.cd).length > 0;
  });

  protected choose(index: number, cd: string): void {
    const node = this.rows()[index]?.options.find((option) => option.cd === Number(cd)) ?? null;
    this.selected.update((all) => all.map((current, i) => (i === index ? node : current)));
    this.emit();
  }

  protected goDown(): void {
    this.selected.update((all) => [...all, null]);
    this.emit();
  }

  /** Drops the last row: the node of the row above becomes the result again. */
  protected goUp(): void {
    this.selected.update((all) => all.slice(0, -1));
    this.emit();
  }

  private childrenOf(parentCd: number | null): NodeEntry[] {
    return this.nodes().filter((node) => node.parentCd === parentCd);
  }

  private emit(): void {
    this.chosen.emit(
      this.selected()
        .filter((node) => node !== null)
        .at(-1) ?? null,
    );
  }
}
