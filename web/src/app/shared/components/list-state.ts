import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { t } from '../../core/i18n';

/**
 * What a list shows when it has no rows: shimmering grey bars while it loads, else a quiet icon and the message saying why it is
 * empty. Put it in the one cell of a table's empty row, or under a list.
 */
@Component({
  selector: 'app-list-state',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col items-center justify-center gap-2.5 px-4 py-10 text-center' },
  template: `
    @if (loading()) {
      <span class="flex w-full max-w-3xl flex-col gap-3" role="status">
        <span class="sr-only">{{ t('Loading…') }}</span>
        <span class="skeleton w-[85%]" aria-hidden="true"></span>
        <span class="skeleton w-[70%]" aria-hidden="true"></span>
        <span class="skeleton w-[92%]" aria-hidden="true"></span>
        <span class="skeleton w-[60%]" aria-hidden="true"></span>
      </span>
    } @else {
      <span
        class="grid size-11 place-items-center rounded-full border border-line bg-surface-2 text-muted"
        aria-hidden="true"
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path
            d="M4 13l2.5-7h11L20 13M4 13v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5M4 13h4.5l1 2h5l1-2H20"
          />
        </svg>
      </span>
      <span class="max-w-md text-sm text-muted">{{ text() }}</span>
    }
  `,
})
export class ListState {
  protected readonly t = t;
  readonly loading = input(false);
  /** Why the list is empty, already in the reader's language. */
  readonly text = input('');
}
