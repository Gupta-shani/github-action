import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  effect,
  inject,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { t } from '../../core/i18n';
import { returnPath } from '../../core/return-path';

/** Says that the session ended (timed out, or ended elsewhere) and takes the person to sign in. One of these sits in the shell. */
@Component({
  selector: 'app-session-ended',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog
      #dialog
      class="m-auto w-[min(400px,calc(100vw-32px))] rounded-[14px] border border-line p-5"
      aria-labelledby="session-ended-title"
      (close)="signIn()"
    >
      <div class="flex flex-col gap-4">
        <h2 id="session-ended-title" class="font-display text-lg font-semibold">
          {{ t('Session expired') }}
        </h2>
        <p class="text-sm">{{ t('Your session has ended. Sign in again.') }}</p>
        <div class="flex justify-end">
          <button type="button" class="btn-primary" (click)="dialog.close()">
            {{ t('Sign in again') }}
          </button>
        </div>
      </div>
    </dialog>
  `,
})
export class SessionEnded {
  protected readonly t = t;
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    effect(() => {
      const dialog = this.dialog().nativeElement;
      if (this.auth.expired() && !dialog.open) dialog.showModal();
    });
  }

  /** The button or Escape closes the dialog: either way the next step is the login page (back to a plot or photo page after). */
  protected signIn(): void {
    this.auth.acknowledgeExpiry();
    const next = returnPath(this.router.url);
    void this.router.navigate(['/login'], next ? { queryParams: { next } } : {});
  }
}
