import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { t } from '../../core/i18n';

let next = 0;

/**
 * The "more actions" button of a table row: a ⋯ button that opens a short menu of the row's less frequent actions. The
 * menu is a popover (it stays above the table's own scrolling), closes on Escape, a click outside, or once an item is
 * chosen, and the arrow keys move between its items. Put the items inside as buttons with class "menu-item".
 */
@Component({
  selector: 'app-row-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'inline-flex' },
  template: `
    <button
      #trigger
      type="button"
      class="btn-sm !w-8 !px-0"
      aria-haspopup="menu"
      [attr.aria-expanded]="open()"
      [attr.aria-controls]="id"
      [attr.aria-label]="label() || t('More actions')"
      [title]="label() || t('More actions')"
      (click)="toggle()"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <circle cx="5" cy="12" r="1.8" />
        <circle cx="12" cy="12" r="1.8" />
        <circle cx="19" cy="12" r="1.8" />
      </svg>
    </button>
    <div
      #panel
      popover="auto"
      role="menu"
      tabindex="-1"
      class="row-menu"
      [id]="id"
      (toggle)="toggled($event)"
      (click)="chosen($event)"
      (keydown)="key($event)"
    >
      <ng-content />
    </div>
  `,
})
export class RowMenu {
  protected readonly t = t;
  /** Names the button for screen readers, e.g. "More actions for Naini layout". */
  readonly label = input('');
  protected readonly id = `row-menu-${++next}`;
  protected readonly open = signal(false);
  private readonly trigger = viewChild.required<ElementRef<HTMLButtonElement>>('trigger');
  private readonly panel = viewChild.required<ElementRef<HTMLElement>>('panel');

  protected toggle(): void {
    const panel = this.panel().nativeElement;
    if (this.open()) panel.hidePopover?.();
    else panel.showPopover?.();
  }

  /** Under the button, its right edge on the button's; above it when there is no room below. */
  protected toggled(event: Event): void {
    const opened = (event as ToggleEvent).newState === 'open';
    this.open.set(opened);
    const panel = this.panel().nativeElement;
    if (!opened) return;
    const rect = this.trigger().nativeElement.getBoundingClientRect();
    const height = panel.offsetHeight;
    const up = window.innerHeight - rect.bottom < height + 16 && rect.top > height + 16;
    panel.style.top = `${up ? rect.top - height - 6 : rect.bottom + 6}px`;
    panel.style.left = `${Math.max(8, rect.right - panel.offsetWidth)}px`;
    this.items()[0]?.focus();
  }

  protected chosen(event: Event): void {
    if ((event.target as HTMLElement).closest('.menu-item')) this.close();
  }

  protected key(event: KeyboardEvent): void {
    const items = this.items();
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      items[(at + step + items.length) % items.length]?.focus();
    } else if (event.key === 'Tab') {
      this.close();
    }
  }

  private close(): void {
    // Older browsers and the test runner have no popover API: the menu then simply stays as it is.
    this.panel().nativeElement.hidePopover?.();
    this.trigger().nativeElement.focus();
  }

  private items(): HTMLButtonElement[] {
    return [...this.panel().nativeElement.querySelectorAll<HTMLButtonElement>('.menu-item:not(:disabled)')];
  }
}
