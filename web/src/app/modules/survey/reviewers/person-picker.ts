import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { errorMessage } from '../../../core/api-error';
import { t } from '../../../core/i18n';
import type { ReviewerPerson } from '../../../core/services/survey.service';

/** Wait for a pause in typing before asking the server, so a fast typist makes one request. */
const PAUSE_MS = 250;

/**
 * Finds a person by typing a few letters of the name: the server looks them up as you type and sends at most 20, so it works
 * for any number of people. The pick is shown as a chip with a button to choose again. Arrow keys move through the list,
 * Enter picks, Escape or leaving the box closes it.
 */
@Component({
  selector: 'app-person-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex flex-col gap-1.5">
      <label class="text-[0.8125rem] font-medium text-label" [for]="id">{{ label() }}</label>
      @if (picked(); as person) {
        <div
          class="flex items-center justify-between gap-2 rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-sm"
        >
          <span class="min-w-0 break-words"
            ><span class="font-medium">{{ person.fullName }}</span>
            @if (person.designation) {
              <span class="text-muted"> · {{ person.designation }}</span>
            }
          </span>
          <button type="button" class="btn-sm shrink-0" (click)="clear()">{{ t('Change') }}</button>
        </div>
      } @else {
        <input
          [id]="id"
          class="text-input"
          type="search"
          maxlength="60"
          autocomplete="off"
          role="combobox"
          aria-autocomplete="list"
          [attr.aria-expanded]="open()"
          [attr.aria-controls]="id + '-list'"
          [attr.aria-activedescendant]="active() >= 0 ? id + '-option-' + active() : null"
          [placeholder]="t('Type a name')"
          [value]="query()"
          (input)="type($any($event.target).value)"
          (focus)="find(query())"
          (blur)="close()"
          (keydown)="key($event)"
        />
        @if (open()) {
          <ul
            [id]="id + '-list'"
            role="listbox"
            class="max-h-56 overflow-auto rounded-[10px] border border-line bg-surface p-1 shadow-lg"
          >
            @for (person of found(); track person.userId; let at = $index) {
              <!-- mousedown keeps the focus in the box, so picking with the mouse does not close the list first; the keys are
                   handled by the box, which keeps the focus -->
              <!-- eslint-disable-next-line @angular-eslint/template/click-events-have-key-events -->
              <li
                [id]="id + '-option-' + at"
                role="option"
                tabindex="-1"
                class="cursor-pointer rounded-md px-2.5 py-1.5 text-sm hover:bg-hover"
                [class.bg-tint]="at === active()"
                [attr.aria-selected]="at === active()"
                (mousedown)="$event.preventDefault()"
                (click)="pick(person)"
              >
                <span class="font-medium">{{ person.fullName }}</span>
                @if (person.designation) {
                  <span class="text-xs text-muted"> · {{ person.designation }}</span>
                }
              </li>
            } @empty {
              @if (error()) {
                <li class="px-2.5 py-2 text-[0.8125rem] text-danger" role="alert">
                  {{ t.any(error()) }}
                </li>
              } @else {
                <li class="px-2.5 py-2 text-[0.8125rem] text-muted">
                  {{ loading() ? t('Loading…') : t('No one found who can review here.') }}
                </li>
              }
            }
          </ul>
        }
      }
    </div>
  `,
})
export class PersonPicker {
  protected readonly t = t;
  private static count = 0;
  protected readonly id = `person-picker-${++PersonPicker.count}`;

  readonly label = input.required<string>();
  /** Looks people up by name; what the person may do is the server's decision. */
  readonly source = input.required<(q: string) => Promise<ReviewerPerson[]>>();
  readonly chosen = output<ReviewerPerson | null>();

  protected readonly query = signal('');
  protected readonly found = signal<ReviewerPerson[]>([]);
  protected readonly open = signal(false);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  /** The option the arrow keys are on; -1 is none. */
  protected readonly active = signal(-1);
  protected readonly picked = signal<ReviewerPerson | null>(null);
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Counts questions: an answer to an older one is let go. */
  private asked = 0;

  protected type(text: string): void {
    this.query.set(text);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.find(text), PAUSE_MS);
  }

  protected async find(text: string): Promise<void> {
    const ask = ++this.asked;
    this.open.set(true);
    this.loading.set(true);
    this.error.set('');
    try {
      const people = await this.source()(text.trim());
      if (ask !== this.asked) return;
      this.found.set(people);
      this.active.set(-1);
    } catch (error) {
      if (ask !== this.asked) return;
      this.found.set([]);
      this.error.set(errorMessage(error, 'Your session has ended. Sign in again.'));
    } finally {
      if (ask === this.asked) this.loading.set(false);
    }
  }

  protected key(event: KeyboardEvent): void {
    const count = this.found().length;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        event.preventDefault();
        if (!this.open()) {
          void this.find(this.query());
          return;
        }
        if (count === 0) return;
        this.active.update((at) =>
          event.key === 'ArrowDown' ? (at + 1) % count : at <= 0 ? count - 1 : at - 1,
        );
        return;
      case 'Enter': {
        const person = this.found()[this.active()];
        if (this.open() && person) {
          event.preventDefault();
          this.pick(person);
        }
        return;
      }
      case 'Escape':
        if (this.open()) {
          // Closes the list only, not a dialog the picker sits in.
          event.preventDefault();
          event.stopPropagation();
          this.close();
        }
    }
  }

  protected close(): void {
    clearTimeout(this.timer);
    this.asked++;
    this.open.set(false);
    this.loading.set(false);
    this.active.set(-1);
  }

  protected pick(person: ReviewerPerson): void {
    this.close();
    this.picked.set(person);
    this.chosen.emit(person);
  }

  protected clear(): void {
    this.picked.set(null);
    this.query.set('');
    this.chosen.emit(null);
  }

  /** Empties the box (after a person was added). */
  reset(): void {
    this.clear();
    this.found.set([]);
  }
}
