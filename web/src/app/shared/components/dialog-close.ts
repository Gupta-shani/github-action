import { ChangeDetectionStrategy, Component, ElementRef, inject } from '@angular/core';
import { t } from '../../core/i18n';

/**
 * The cross at the top right of a dialog. Put it first inside the dialog: it closes the dialog it is in (the dialog's own
 * close handler runs, as with Escape) and stays in view while a long dialog scrolls.
 */
@Component({
  selector: 'app-dialog-close',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'sticky top-0 z-10 block h-0' },
  template: `
    <button
      type="button"
      class="absolute -top-1 right-0 grid size-8 cursor-pointer place-items-center rounded-full bg-surface text-muted hover:bg-hover hover:text-ink"
      [attr.aria-label]="t('Close')"
      (click)="close()"
    >
      <svg
        viewBox="0 0 24 24"
        class="size-4"
        fill="none"
        stroke="currentColor"
        stroke-width="2.2"
        stroke-linecap="round"
        aria-hidden="true"
      >
        <path d="M6 6l12 12M18 6L6 18" />
      </svg>
    </button>
  `,
})
export class DialogClose {
  protected readonly t = t;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected close(): void {
    this.host.nativeElement.closest('dialog')?.close();
  }
}
