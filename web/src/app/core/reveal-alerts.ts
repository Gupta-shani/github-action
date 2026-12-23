const ALERT = '[role=alert]';
/** Not hidden by display:none on itself or a parent (checkVisibility is missing only in the test DOM). */
const visible = (element: HTMLElement) => element.checkVisibility?.() ?? true;

/** The alert a DOM change shows or rewords: an alert added to the page, or new text inside one already there. */
function alertOf(node: Node): HTMLElement | null {
  if (node instanceof HTMLElement) {
    return node.matches(ALERT) ? node : node.querySelector<HTMLElement>(ALERT);
  }
  return node.parentElement?.closest<HTMLElement>(ALERT) ?? null;
}

/**
 * Every error message on every screen (role="alert") is scrolled into view when it appears or changes, so a person who
 * pressed Save at the bottom of a long form sees why it failed at the top. Nothing moves when the message is already
 * in view, and focus stays where it is: screen readers already announce an alert.
 */
export function revealAlerts(): void {
  let pending: HTMLElement[] = [];
  new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      const nodes =
        mutation.type === 'characterData' ? [mutation.target] : [...mutation.addedNodes];
      for (const node of nodes) {
        const alert = alertOf(node);
        if (alert) pending.push(alert);
      }
    }
    if (pending.length === 0) return;
    // After the page has drawn the change, so the alert has its size and place.
    requestAnimationFrame(() => {
      const shown = pending.filter(
        (alert) => alert.isConnected && alert.textContent?.trim() && visible(alert),
      );
      pending = [];
      const top = shown.sort(
        (a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top,
      )[0];
      top?.scrollIntoView({
        block: 'nearest',
        behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
          ? 'auto'
          : 'smooth',
      });
    });
  }).observe(document.body, { childList: true, characterData: true, subtree: true });
}
