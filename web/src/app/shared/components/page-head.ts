import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { filter, map } from 'rxjs';
import { t } from '../../core/i18n';
import { trail } from '../../core/nav';

/**
 * The teal banner at the top of every screen: where the screen sits in the menu, its title, a line saying what it is
 * for, and the screen's main actions at the right (the content). Content with the `meta` attribute goes under the title.
 */
@Component({
  selector: 'app-page-head',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'page-hero' },
  template: `
    <div class="flex min-w-0 flex-col gap-1.5">
      @if (crumbs().length) {
        <nav [attr.aria-label]="t('Breadcrumb')">
          <ol class="flex flex-wrap items-center gap-1.5 text-[0.8125rem] font-semibold text-white/85">
            <li><a class="hover:text-white hover:underline" routerLink="/">{{ t('Dashboard') }}</a></li>
            @for (crumb of crumbs(); track crumb.label) {
              <li aria-hidden="true">›</li>
              <li>
                @if (crumb.path && !last(crumb)) {
                  <a class="hover:text-white hover:underline" [routerLink]="crumb.path" [queryParams]="entryQuery()">{{
                    t.any(crumb.label)
                  }}</a>
                } @else {
                  <span [attr.aria-current]="last(crumb) ? 'page' : null">{{ t.any(crumb.label) }}</span>
                }
              </li>
            }
          </ol>
        </nav>
      }
      @if (kicker()) {
        <p class="text-[0.8125rem] font-semibold text-white/90">{{ kicker() }}</p>
      }
      <h1 class="page-title">{{ title() }}</h1>
      @if (sub()) {
        <p class="page-sub">{{ sub() }}</p>
      }
      <ng-content select="[meta]" />
    </div>
    <div class="flex flex-wrap items-center gap-2.5 empty:hidden">
      <ng-content />
    </div>
  `,
})
export class PageHead {
  protected readonly t = t;
  readonly title = input.required<string>();
  readonly sub = input<string>();
  /** A short line above the title (the dashboard's greeting). */
  readonly kicker = input<string>();
  /** A page below a menu entry (a detail page) names itself: the trail then links back to the entry. */
  readonly detail = input(false);
  /** Query of the link back to the menu entry (a detail page returning to a filtered list). */
  readonly entryQuery = input<Record<string, string>>({});

  private readonly router = inject(Router);
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => this.router.url),
    ),
    { initialValue: this.router.url },
  );
  protected readonly crumbs = computed(() => {
    const steps = trail(this.url());
    return this.detail() && steps.length ? [...steps, { label: this.title() }] : steps;
  });

  protected last(crumb: { label: string }): boolean {
    return this.crumbs().at(-1) === crumb;
  }
}
