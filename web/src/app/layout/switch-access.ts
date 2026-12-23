import { ChangeDetectionStrategy, Component, effect, inject, output, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { errorMessage } from '../core/api-error';
import { AuthService, type SessionChoices } from '../core/services/auth.service';
import { t } from '../core/i18n';

/**
 * The role and the place the signed-in user works under, in the header, each only when there is more than one to pick.
 * Picking another one switches at once, without signing in again (the API opens a new session for this tab).
 */
@Component({
  selector: 'app-switch-access',
  imports: [ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-wrap items-center gap-2' },
  template: `
    <form class="contents" [formGroup]="form">
      @if (choices().assignments.length > 1) {
        <select
          class="header-select w-44"
          formControlName="assignmentId"
          [attr.aria-label]="t('Role')"
          (change)="apply()"
        >
          @for (choice of choices().assignments; track choice.assignmentId) {
            <option [ngValue]="choice.assignmentId">{{ choice.roleName }}</option>
          }
        </select>
      }
      @if (choices().places.length > 1) {
        <select
          class="header-select w-56"
          formControlName="placeId"
          [attr.aria-label]="t('Place')"
          (change)="apply()"
        >
          <option [ngValue]="null">{{ t('All my places') }}</option>
          @for (place of choices().places; track place.id) {
            <option [ngValue]="place.id">{{ place.name }}</option>
          }
        </select>
      }
    </form>
    @if (error()) {
      <p class="basis-full text-xs font-medium text-[#FF9B9B]" role="alert">{{ t.any(error()) }}</p>
    }
  `,
})
export class SwitchAccess {
  protected readonly t = t;
  private readonly auth = inject(AuthService);
  protected readonly form = inject(NonNullableFormBuilder).group({
    assignmentId: 0,
    placeId: null as number | null,
  });
  protected readonly choices = signal<SessionChoices>({ assignments: [], places: [] });
  protected readonly error = signal('');
  private busy = false;
  /** The session changed: the page shown must load its data again. */
  readonly switched = output();

  constructor() {
    void this.load();
    // The selects always show the session's own role and place, also after a refused switch. Reading choices() sets
    // them again once the options exist, so each select shows its pick.
    effect(() => {
      this.choices();
      this.showSession();
    });
  }

  private showSession(): void {
    const session = this.auth.session();
    this.form.setValue({
      assignmentId: session?.assignment.assignmentId ?? 0,
      placeId: session?.placeId ?? null,
    });
  }

  private async load(): Promise<void> {
    try {
      this.choices.set(await this.auth.choices());
    } catch (error) {
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    }
  }

  protected async apply(): Promise<void> {
    const { assignmentId, placeId } = this.form.getRawValue();
    const session = this.auth.session();
    if (
      this.busy ||
      (session?.assignment.assignmentId === assignmentId && session.placeId === placeId)
    ) {
      return;
    }
    this.error.set('');
    this.busy = true;
    this.form.disable();
    try {
      await this.auth.switchTo(assignmentId, placeId);
      this.switched.emit();
    } catch (error) {
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
      this.showSession();
    } finally {
      this.form.enable();
      this.busy = false;
    }
  }
}
