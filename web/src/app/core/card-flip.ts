import type { ActivatedRouteSnapshot, ViewTransitionInfo } from '@angular/router';

const CARD_PAGES = ['login', 'change-password', 'forgot-password'];

const page = (route: ActivatedRouteSnapshot): string | undefined => {
  let leaf = route;
  while (leaf.firstChild) leaf = leaf.firstChild;
  return leaf.routeConfig?.path;
};

/**
 * Between the sign-in card and the change-password or forgot-password card the page turns like a card (styles.css has the motion).
 * Every other navigation, and a person who asked for less motion, gets a transition with no animation (styles.css), so
 * it ends on the next frame. It is not skipped: Angular logs a skipped transition as an AbortError in the console.
 */
export function flipCards({ from, to }: ViewTransitionInfo): void {
  const here = page(from);
  const there = page(to);
  const flips =
    here !== undefined &&
    there !== undefined &&
    here !== there &&
    CARD_PAGES.includes(here) &&
    CARD_PAGES.includes(there) &&
    !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const root = document.documentElement;
  // The class stays on after the turn: taking it off would start the card's entrance animation over, so the card would
  // appear to reload. The next navigation that is not a turn takes it off before its page is drawn.
  root.classList.toggle('card-turned', flips);
}
