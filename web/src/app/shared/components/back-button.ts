import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { Location } from '@angular/common';
import { Router } from '@angular/router';
import { t } from '../../core/i18n';

/**
 * "Back" at the top of a screen: goes to the page the person came from; when the screen was opened directly (no earlier
 * page in this app), goes to the home page instead.
 */
@Component({
  selector: 'app-back-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button
      type="button"
      [class]="
        link()
          ? 'inline-flex cursor-pointer items-center gap-1 text-[0.8125rem] font-medium text-accent-ink underline hover:no-underline'
          : 'btn-sm inline-flex items-center gap-1.5'
      "
      (click)="back()"
    >
      <svg
        viewBox="0 0 24 24"
        class="size-4"
        fill="none"
        stroke="currentColor"
        stroke-width="2.2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M15 6l-6 6 6 6" />
      </svg>
      {{ t('Back') }}
    </button>
  `,
})
export class BackButton {
  /** Shown as an underlined text link instead of a button. */
  readonly link = input(false);
  protected readonly t = t;
  private readonly location = inject(Location);
  private readonly router = inject(Router);

  protected back(): void {
    const first = (this.location.getState() as { navigationId?: number } | null)?.navigationId;
    if (first !== undefined && first > 1) this.location.back();
    else void this.router.navigateByUrl('/');
  }
}
