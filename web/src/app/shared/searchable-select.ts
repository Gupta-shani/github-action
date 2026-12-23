import { t } from '../core/i18n';

/** A list shown for a select; at most one is open. */
interface Open {
  select: HTMLSelectElement;
  panel: HTMLElement;
  search: HTMLInputElement;
  list: HTMLUListElement;
  /** The options that match the search, in order. */
  shown: HTMLLIElement[];
  active: number;
}

const GAP = 6;
const MAX_LIST = 320;
const MIN_WIDTH = 200;
let current: Open | null = null;
let counter = 0;

const isSingle = (el: EventTarget | null): el is HTMLSelectElement =>
  el instanceof HTMLSelectElement && !el.multiple && el.size <= 1 && !el.disabled;

/**
 * Every select of the portal can be searched. A click or a key on a select opens a list with a search box in place of the
 * browser's own list, and a pick sets the value and fires `input` and `change` exactly as a native pick does, so the screens
 * need no change. Call once, when the app starts.
 */
export function searchableSelects(): void {
  document.addEventListener('mousedown', onMouseDown, true);
  document.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('resize', () => close());
  document.addEventListener('scroll', onScroll, true);
}

function onMouseDown(event: MouseEvent): void {
  const target = event.target;
  if (current && target instanceof Node && !current.panel.contains(target)) {
    const same = current.select === target;
    close();
    if (same) {
      event.preventDefault();
      return;
    }
  }
  if (event.button === 0 && isSingle(target)) {
    event.preventDefault(); // the browser's own list must not open
    target.focus();
    openList(target);
  }
}

function onKeyDown(event: KeyboardEvent): void {
  if (current || !isSingle(event.target) || event.altKey || event.ctrlKey || event.metaKey) {
    return;
  }
  if ([' ', 'Enter', 'ArrowDown', 'ArrowUp'].includes(event.key)) {
    event.preventDefault();
    openList(event.target);
  }
}

function onScroll(event: Event): void {
  if (current && event.target instanceof Node && !current.panel.contains(event.target)) {
    close();
  }
}

function openList(select: HTMLSelectElement): void {
  const id = `select-search-${++counter}`;
  const panel = document.createElement('div');
  panel.className = 'select-search';
  const search = document.createElement('input');
  search.type = 'search';
  search.className = 'select-search-input';
  search.autocomplete = 'off';
  search.placeholder = t('Search');
  search.setAttribute('role', 'combobox');
  search.setAttribute('aria-label', t('Search'));
  search.setAttribute('aria-expanded', 'true');
  search.setAttribute('aria-controls', id);
  search.setAttribute('aria-autocomplete', 'list');
  const list = document.createElement('ul');
  list.id = id;
  list.setAttribute('role', 'listbox');
  panel.append(search, list);
  // Inside an open dialog, anything outside it cannot be reached; so the list goes inside that dialog.
  (select.closest('dialog[open]') ?? document.body).append(panel);

  const open: Open = { select, panel, search, list, shown: [], active: -1 };
  current = open;
  select.setAttribute('aria-expanded', 'true');
  fill(open, '');
  place(open);
  search.addEventListener('input', () => fill(open, search.value));
  search.addEventListener('keydown', (event) => onSearchKey(open, event));
  list.addEventListener('mousedown', (event) => event.preventDefault()); // the search box keeps the focus
  list.addEventListener('mouseover', (event) => {
    const index = open.shown.indexOf((event.target as Element).closest('li') as HTMLLIElement);
    if (index >= 0 && index !== open.active) {
      activate(open, index, false);
    }
  });
  list.addEventListener('click', (event) => {
    const item = (event.target as Element).closest('li');
    if (item instanceof HTMLLIElement) {
      pick(open, item);
    }
  });
  search.focus();
}

/** The options that contain the text, with the selected one (or the first) active. */
function fill(open: Open, text: string): void {
  const query = text.trim().toLowerCase();
  open.list.replaceChildren();
  open.shown = [];
  for (const option of Array.from(open.select.options)) {
    const label = option.textContent?.trim() ?? '';
    if (option.hidden || !label.toLowerCase().includes(query)) {
      continue;
    }
    const item = document.createElement('li');
    item.id = `${open.list.id}-${option.index}`;
    item.dataset['index'] = String(option.index);
    item.textContent = label;
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', String(option.selected));
    if (option.disabled) {
      item.setAttribute('aria-disabled', 'true');
    }
    open.list.append(item);
    open.shown.push(item);
  }
  if (open.shown.length === 0) {
    const none = document.createElement('li');
    none.textContent = t('Nothing matches.');
    none.setAttribute('role', 'presentation');
    none.className = 'select-search-empty';
    open.list.append(none);
  }
  const selected = open.shown.findIndex((item) => item.getAttribute('aria-selected') === 'true');
  activate(open, query ? 0 : Math.max(selected, 0));
}

/** Makes one option the highlighted one; the keyboard scrolls to it, the pointer does not move the list. */
function activate(open: Open, index: number, scroll = true): void {
  open.shown[open.active]?.classList.remove('active');
  open.active = open.shown.length === 0 ? -1 : Math.min(Math.max(index, 0), open.shown.length - 1);
  const item = open.shown[open.active];
  if (item) {
    item.classList.add('active');
    open.search.setAttribute('aria-activedescendant', item.id);
    if (scroll) {
      item.scrollIntoView?.({ block: 'nearest' });
    }
  } else {
    open.search.removeAttribute('aria-activedescendant');
  }
}

function onSearchKey(open: Open, event: KeyboardEvent): void {
  const move = (to: number): void => {
    event.preventDefault();
    activate(open, to);
  };
  switch (event.key) {
    case 'ArrowDown':
      return move(open.active + 1);
    case 'ArrowUp':
      return move(open.active - 1);
    case 'Home':
      return move(0);
    case 'End':
      return move(open.shown.length - 1);
    case 'Enter': {
      event.preventDefault();
      const item = open.shown[open.active];
      if (item) {
        pick(open, item);
      }
      return;
    }
    case 'Escape':
      event.preventDefault(); // a dialog around the select must stay open
      event.stopPropagation();
      return close(true);
    case 'Tab':
      return close();
  }
}

function pick(open: Open, item: HTMLLIElement): void {
  if (item.getAttribute('aria-disabled') === 'true') {
    return;
  }
  const { select } = open;
  const index = Number(item.dataset['index']);
  const changed = select.selectedIndex !== index;
  select.selectedIndex = index;
  close(true);
  if (changed) {
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

/** Below the select, as wide as it is; above it when there is more room there. */
function place(open: Open): void {
  const rect = open.select.getBoundingClientRect();
  const below = window.innerHeight - rect.bottom - GAP - 16;
  const above = rect.top - GAP - 16;
  const up = below < 220 && above > below;
  const room = Math.min(MAX_LIST, (up ? above : below) - 60);
  const { style } = open.panel;
  const width = Math.max(rect.width, MIN_WIDTH);
  style.width = `${width}px`;
  style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`;
  style.top = up ? '' : `${rect.bottom + GAP}px`;
  style.bottom = up ? `${window.innerHeight - rect.top + GAP}px` : '';
  open.list.style.maxHeight = `${Math.max(room, 120)}px`;
}

function close(focusSelect = false): void {
  if (!current) {
    return;
  }
  const { select, panel } = current;
  current = null;
  panel.remove();
  select.removeAttribute('aria-expanded');
  if (focusSelect === true) {
    select.focus();
  }
}
