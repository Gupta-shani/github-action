import { Directive, inject, input } from '@angular/core';
import { Router } from '@angular/router';

/**
 * A summary card that opens its list (as the v2 dashboard board does): the whole card is the link. With no link
 * (the person may not open that list, or the card has none) it stays a plain card.
 */
@Directive({
  selector: '[appCardLink]',
  host: {
    '[class.kc-link]': 'link() !== null',
    '[attr.role]': "link() ? 'link' : null",
    '[attr.tabindex]': 'link() ? 0 : null',
    '(click)': 'open()',
    '(keydown.enter)': 'key($event)',
    '(keydown.space)': 'key($event)',
  },
})
export class CardLink {
  readonly link = input<string[] | null>(null, { alias: 'appCardLink' });
  private readonly router = inject(Router);

  protected open(): void {
    const link = this.link();
    if (link) void this.router.navigate(link);
  }

  protected key(event: Event): void {
    if (!this.link()) return;
    event.preventDefault();
    this.open();
  }
}
