import { signal } from '@angular/core';
import { COOKIE, readCookie, writeCookie } from './cookie';
import { HI } from './hi';

export type Lang = 'en' | 'hi';
/** A text of the interface, in English. The English text is the key; hi.ts holds its Hindi. */
export type Key = keyof typeof HI;

const STORAGE_KEY = COOKIE.lang;

function stored(): Lang {
  return readCookie(STORAGE_KEY) === 'hi' ? 'hi' : 'en'; // cookies blocked: English until the person switches
}

const current = signal<Lang>(stored());
document.documentElement.lang = current();

/** The language of the interface. Reading it in a template redraws that template when the language changes. */
export const lang = current.asReadonly();

export function setLang(next: Lang): void {
  current.set(next);
  document.documentElement.lang = next;
  writeCookie(STORAGE_KEY, next);
}

const fill = (text: string, values: unknown[]): string =>
  values.length === 0
    ? text
    : text.replace(/\{(\d)\}/g, (_, index) => String(values[Number(index)] ?? ''));

/**
 * Long texts with values ({0}…) as patterns, for API messages that carry values (plot numbers, metres). Short ones
 * ("Field {0}") are left out: they would also match a person's own labels.
 */
let patterns: { match: RegExp; hindi: string }[] | null = null;
const valuePatterns = () =>
  (patterns ??= Object.entries(HI as Record<string, string>)
    .filter(([english]) => /\{\d\}/.test(english) && english.replace(/\{\d\}/g, '').length >= 30)
    .map(([english, hindi]) => {
      const seen = new Set<string>();
      const source = english
        .split(/(\{\d\})/)
        .map((part) => {
          if (!/^\{\d\}$/.test(part)) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const name = `v${part[1]}`;
          if (seen.has(name)) return `\\k<${name}>`;
          seen.add(name);
          return `(?<${name}>.+?)`;
        })
        .join('');
      return { match: new RegExp(`^${source}$`), hindi };
    }));

/** The Hindi of an API message with values, the values put back in their places; null when no pattern fits. */
function hindiWithValues(text: string): string | null {
  for (const { match, hindi } of valuePatterns()) {
    const groups = match.exec(text)?.groups;
    if (groups) return hindi.replace(/\{(\d)\}/g, (_, index) => groups[`v${index}`] ?? '');
  }
  return null;
}

/** For text that is not known when the app is built (a label held in a list, a message of the API): its Hindi when the app knows it, else the text as it came. */
const any = (text: string | null | undefined): string =>
  current() === 'hi' && text
    ? ((HI as Record<string, string>)[text] ?? hindiWithValues(text) ?? text)
    : (text ?? '');

/** The text in the chosen language; {0}, {1} ... are replaced by the values. */
export const t = Object.assign(
  (key: Key, ...values: unknown[]): string => fill(current() === 'hi' ? HI[key] : key, values),
  { any },
);
