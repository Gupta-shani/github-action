import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { t } from '../../../../core/i18n';

/** Resources and their permissions are two lists of one subject: these tabs switch between the two screens. */
@Component({
  selector: 'app-catalog-tabs',
  imports: [RouterLink, RouterLinkActive],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav class="tabs" [attr.aria-label]="t('Resources and mappings')">
      @for (tab of tabs; track tab.path) {
        <a class="tab" [routerLink]="tab.path" routerLinkActive ariaCurrentWhenActive="page">{{
          t(tab.label)
        }}</a>
      }
    </nav>
  `,
})
export class CatalogTabs {
  protected readonly t = t;
  protected readonly tabs = [
    { path: '/users/resources', label: 'Resources' },
    { path: '/users/resource-action-mapping', label: 'Resource Action Mapping' },
  ] as const;
}
