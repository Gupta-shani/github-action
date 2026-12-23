import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { t } from '../../../core/i18n';
import { Reviewers } from '../reviewers/reviewers';
import { MapColoursTab } from './map-colours';

type Tab = 'review' | 'colours';

/** Survey settings an admin changes: reviewer mode and the reviewers per scheme, and the map colours of surveyed plots. The tab is in the address. */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-admin-settings',
  imports: [PageHead, Reviewers, MapColoursTab],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex flex-col gap-5">
      <app-page-head [title]="t('Configuration')" />
      <div class="tabs" role="tablist" [attr.aria-label]="t('Configuration')">
        @for (item of tabs; track item.id) {
          <button
            type="button"
            role="tab"
            [id]="'tab-' + item.id"
            class="tab"
            [attr.aria-selected]="tab() === item.id"
            [attr.aria-controls]="'panel-' + item.id"
            (click)="show(item.id)"
          >
            {{ item.label }}
          </button>
        }
      </div>
      <div role="tabpanel" [id]="'panel-' + tab()" [attr.aria-labelledby]="'tab-' + tab()">
        @if (tab() === 'review') {
          <app-reviewers />
        } @else {
          <app-map-colours />
        }
      </div>
    </div>
  `,
})
export class AdminSettingsPage {
  protected readonly t = t;
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected readonly tabs: { id: Tab; label: string }[] = [
    { id: 'review', label: t('Reviewers') },
    { id: 'colours', label: t('Colour configuration') },
  ];
  protected readonly tab = signal<Tab>(
    this.route.snapshot.queryParamMap.get('tab') === 'colours' ? 'colours' : 'review',
  );

  protected show(tab: Tab): void {
    this.tab.set(tab);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: tab === 'review' ? null : tab },
      replaceUrl: true,
    });
  }
}
