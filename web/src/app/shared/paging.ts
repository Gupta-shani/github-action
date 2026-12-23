import { DestroyRef, computed, inject, signal } from '@angular/core';

/** The page sizes a list offers; the first page shows DEFAULT_PAGE_SIZE rows. */
export const PAGE_SIZES = [10, 25, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 25;
/** The API counts a list up to this many rows, and answers one more when there are more (see COUNT_CAP there). */
export const COUNT_CAP = 10_000;
/** How long typing must pause before a search is sent. */
const SEARCH_DELAY_MS = 250;

/** What a list paged on the server is asked for: the words, how many rows, and from which row. */
export interface ListParams {
  q: string;
  limit: number;
  offset: number;
}

/** The same, for the lists that count pages from 1. */
export interface PageParams {
  q?: string;
  page: number;
  pageSize: number;
}

/** One page of a list the server holds, and how many rows the whole list has. */
export interface Page<T> {
  rows: T[];
  total: number;
}

/**
 * Pages of a list the server holds: a new page, page size, filter or new words (after a pause in typing) load again through
 * `reload`, which asks for `query()` (or `pageQuery()`) and hands the answer's count to `settle`. Each load takes a number
 * from `begin()`; only the answer of the latest (`latest(n)`) is shown, so a slow early search never covers a later one.
 * Made in an injection context.
 */
export class ServerPaging {
  /** The page shown, from 0. */
  readonly page = signal(0);
  readonly size = signal<number>(DEFAULT_PAGE_SIZE);
  readonly total = signal(0);
  /** The words searched for. */
  readonly q = signal('');
  /** What is typed in the search box, as typed: a box drawn again shows it without losing a space. */
  readonly text = signal('');
  readonly pages = computed(() => Math.max(1, Math.ceil(this.total() / this.size())));
  readonly current = this.page.asReadonly();
  /** The serial numbers of the first and the last row shown. */
  readonly firstSerial = computed(() => this.page() * this.size() + 1);
  readonly lastSerial = computed(() => Math.min(this.total(), (this.page() + 1) * this.size()));
  /** The API stopped counting (it answers COUNT_CAP + 1 then): the list says "more than COUNT_CAP". A list counted in full shows its count. */
  readonly capped = computed(() => this.total() === COUNT_CAP + 1);
  private timer: ReturnType<typeof setTimeout> | undefined;
  private calls = 0;

  constructor(private readonly reload: () => void) {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  /** What to ask the API for (lists that take limit and offset). */
  query(): ListParams {
    return { q: this.q(), limit: this.size(), offset: this.page() * this.size() };
  }

  /** What to ask the API for (lists that take page and pageSize, from page 1). */
  pageQuery(): PageParams {
    return { ...(this.q() ? { q: this.q() } : {}), page: this.page() + 1, pageSize: this.size() };
  }

  /** A number for a new load. */
  begin(): number {
    return ++this.calls;
  }

  /** Whether the load with this number is still the latest, so its answer is the one to show. */
  latest(call: number): boolean {
    return call === this.calls;
  }

  go(page: number): void {
    const next = Math.max(0, Math.min(page, this.pages() - 1));
    if (next !== this.page()) {
      this.page.set(next);
      this.reload();
    }
  }

  /** Another page size: the first page again. */
  resize(size: number): void {
    if (size !== this.size() && PAGE_SIZES.includes(size as (typeof PAGE_SIZES)[number])) {
      this.size.set(size);
      this.restart();
    }
  }

  /** The first page again, for a new filter. */
  restart(): void {
    clearTimeout(this.timer);
    this.page.set(0);
    this.reload();
  }

  /** New words: the first page of what matches, once typing pauses. The same words again load nothing. */
  search(term: string): void {
    this.text.set(term);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const words = term.trim();
      if (words === this.q()) return;
      this.q.set(words);
      this.restart();
    }, SEARCH_DELAY_MS);
  }

  /**
   * Takes the count of an answer. When the list got shorter than the page asked for (a row went), the last page is loaded
   * instead and true is returned: the answer in hand is not the one to show.
   */
  settle(total: number): boolean {
    this.total.set(total);
    if (this.page() > 0 && this.page() >= this.pages()) {
      this.page.set(this.pages() - 1);
      this.reload();
      return true;
    }
    return false;
  }
}
