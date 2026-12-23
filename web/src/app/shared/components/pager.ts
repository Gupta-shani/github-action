import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { t } from '../../core/i18n';
import { COUNT_CAP, PAGE_SIZES, type ServerPaging } from '../paging';

let nextId = 0;

/**
 * The foot of a list paged on the server: which rows are shown of how many, the page size, and the pages (the first, the
 * last and the ones around the page shown). Nothing while the list is empty.
 */
@Component({
  selector: 'app-pager',
  imports: [DecimalPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let p = paging();
    @if (p.total() > 0) {
      <nav
        class="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-[0.8125rem]"
        [attr.aria-label]="t('Pages')"
      >
        <span class="text-muted tabular-nums">{{
          p.capped()
            ? t(
                '{0}–{1} of more than {2}',
                p.firstSerial() | number,
                p.lastSerial() | number,
                cap | number
              )
            : t(
                '{0}–{1} of {2}',
                p.firstSerial() | number,
                p.lastSerial() | number,
                p.total() | number
              )
        }}</span>
        <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span class="flex items-center gap-2">
            <label class="text-muted" [for]="id">{{ t('Rows') }}</label>
            <select [id]="id" #sz class="!min-h-9 !w-20" (change)="p.resize(+sz.value)">
              @for (size of sizes; track size) {
                <option [value]="size" [selected]="size === p.size()">{{ size }}</option>
              }
            </select>
          </span>
          <span class="flex items-center gap-1.5">
            <button
              type="button"
              class="btn-sm !w-9 !px-0"
              [title]="t('Previous')"
              [disabled]="busy() || p.current() === 0"
              (click)="p.go(p.current() - 1)"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="m15 6-6 6 6 6" />
              </svg>
              <span class="sr-only">{{ t('Previous') }}</span>
            </button>
            @for (n of numbers(); track $index) {
              @if (n === null) {
                <span class="px-1 text-muted" aria-hidden="true">…</span>
              } @else {
                <button
                  type="button"
                  class="btn-sm min-w-9 tabular-nums"
                  [class.!border-accent]="n === p.current()"
                  [class.!bg-accent]="n === p.current()"
                  [class.!text-white]="n === p.current()"
                  [attr.aria-current]="n === p.current() ? 'page' : null"
                  [attr.aria-label]="t('Page {0}', n + 1)"
                  [disabled]="busy()"
                  (click)="p.go(n)"
                >
                  {{ n + 1 | number }}
                </button>
              }
            }
            <button
              type="button"
              class="btn-sm !w-9 !px-0"
              [title]="t('Next')"
              [disabled]="busy() || p.current() + 1 >= p.pages()"
              (click)="p.go(p.current() + 1)"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="m9 6 6 6-6 6" />
              </svg>
              <span class="sr-only">{{ t('Next') }}</span>
            </button>
          </span>
        </div>
      </nav>
    }
  `,
})
export class Pager {
  protected readonly t = t;
  protected readonly sizes = PAGE_SIZES;
  protected readonly cap = COUNT_CAP;
  protected readonly id = `pager-size-${++nextId}`;
  readonly paging = input.required<ServerPaging>();
  /** A page is loading: the buttons wait. */
  readonly busy = input(false);

  /** The pages to offer, from 0: the first, the last, and two on each side of the page shown; null where pages are left out. */
  protected readonly numbers = computed(() => {
    const p = this.paging();
    const last = p.pages() - 1;
    const at = p.current();
    const shown = [...new Set([0, last, ...[-2, -1, 0, 1, 2].map((step) => at + step)])]
      .filter((n) => n >= 0 && n <= last)
      .sort((a, b) => a - b);
    return shown.flatMap((n, i) => (i > 0 && n - shown[i - 1]! > 1 ? [null, n] : [n]));
  });
}
