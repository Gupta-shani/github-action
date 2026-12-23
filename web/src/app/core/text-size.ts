import { signal } from '@angular/core';
import { COOKIE, readCookie, writeCookie } from './cookie';

export type TextSize = 'sm' | 'md' | 'lg';

/** The person's own choice if they made one in this browser, else the normal size. */
function initial(): TextSize {
  const stored = readCookie(COOKIE.textSize);
  return stored === 'sm' || stored === 'lg' ? stored : 'md';
}

function apply(size: TextSize): void {
  if (size === 'md') delete document.documentElement.dataset['size'];
  else document.documentElement.dataset['size'] = size;
}

const current = signal<TextSize>(initial());
apply(current());

/** The size of all text (A- / A / A+). styles.css scales the root font size for <html data-size>; every size is in rem. */
export const textSize = current.asReadonly();

export function setTextSize(next: TextSize): void {
  current.set(next);
  apply(next);
  writeCookie(COOKIE.textSize, next);
}
