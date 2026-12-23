import { signal } from '@angular/core';
import { COOKIE, readCookie, writeCookie } from './cookie';

export type Theme = 'light' | 'dark';

const STORAGE_KEY = COOKIE.theme;

/** The person's own choice if they made one in this browser, else what their device is set to. */
function initial(): Theme {
  const stored = readCookie(STORAGE_KEY);
  if (stored === 'light' || stored === 'dark') {
    return stored;
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

const current = signal<Theme>(initial());
document.documentElement.dataset['theme'] = current();

/** The colours of the interface. styles.css gives every colour name its value for the theme on <html data-theme>. */
export const theme = current.asReadonly();

export function setTheme(next: Theme): void {
  current.set(next);
  document.documentElement.dataset['theme'] = next;
  writeCookie(STORAGE_KEY, next);
}

const contrast = signal(readCookie(COOKIE.contrast) === 'high');
applyContrast(contrast());

function applyContrast(high: boolean): void {
  if (high) document.documentElement.dataset['contrast'] = 'high';
  else delete document.documentElement.dataset['contrast'];
}

/** High contrast (black, white lines, yellow accent): styles.css gives every colour name its value for <html data-contrast="high">, over either theme. */
export const highContrast = contrast.asReadonly();

export function setHighContrast(high: boolean): void {
  contrast.set(high);
  applyContrast(high);
  writeCookie(COOKIE.contrast, high ? 'high' : 'normal');
}
