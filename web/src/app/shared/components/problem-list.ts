import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { t } from '../../core/i18n';
import type { Problem } from '../form-problems';

/** The list at the top of a form after Save: each problem names its box, and a click on it goes to the box. */
@Component({
  selector: 'app-problem-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (problems().length > 0) {
      <div class="notice notice-error" role="alert">
        <p class="text-[0.8125rem] font-semibold text-danger">
          {{
            problems().length === 1
              ? t('Fix 1 thing before saving:')
              : t('Fix {0} things before saving:', problems().length)
          }}
        </p>
        <ul class="mt-1.5 flex list-disc flex-col gap-1 pl-5 text-[0.8125rem] text-danger">
          @for (problem of problems(); track problem.id) {
            <li>
              <button
                type="button"
                class="cursor-pointer text-left underline underline-offset-2"
                (click)="goTo(problem.id)"
              >
                {{ t.any(problem.box) }}: {{ t.any(problem.message) }}
              </button>
            </li>
          }
        </ul>
      </div>
    }
  `,
})
export class ProblemList {
  protected readonly t = t;
  readonly problems = input.required<Problem[]>();

  protected goTo(id: string): void {
    document.getElementById(id)?.focus();
  }
}
