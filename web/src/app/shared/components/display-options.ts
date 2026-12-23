import { ChangeDetectionStrategy, Component } from '@angular/core';
import { lang, setLang, t } from '../../core/i18n';
import { setTextSize, textSize, type TextSize } from '../../core/text-size';
import { highContrast, setHighContrast, setTheme, theme } from '../../core/theme';

/**
 * The display choices every page offers: text size (A- / A / A+), Hindi or English, the light or dark theme, and high
 * contrast. Small bordered boxes on the surface colour, as in the top bar of the design.
 */
@Component({
  selector: 'app-display-options',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex items-center gap-1.5' },
  template: `
    <div
      class="flex h-9 items-center overflow-hidden rounded-[9px] border border-line bg-surface text-label max-xs:hidden"
      role="group"
      [attr.aria-label]="t('Text size')"
    >
      @for (size of sizes; track size.value) {
        <button
          type="button"
          class="h-full min-w-8 cursor-pointer border-line px-1.5 text-[0.8125rem] font-semibold transition-colors duration-150 not-last:border-r hover:bg-hover aria-pressed:bg-tint aria-pressed:text-accent-ink"
          [attr.data-size]="size.value"
          [attr.aria-pressed]="textSize() === size.value"
          [attr.aria-label]="t.any(size.label)"
          [title]="t.any(size.label)"
          (click)="setTextSize(size.value)"
        >
          {{ size.text }}
        </button>
      }
    </div>
    <button
      type="button"
      data-option="lang"
      class="flex h-9 cursor-pointer items-center gap-1.5 rounded-[9px] border border-line bg-surface px-2.5 text-[0.8125rem] font-semibold text-label transition-colors duration-150 hover:bg-hover"
      [attr.lang]="lang() === 'hi' ? 'en' : 'hi'"
      [attr.aria-label]="t('Language') + ': ' + (lang() === 'hi' ? 'English' : 'हिंदी')"
      (click)="setLang(lang() === 'hi' ? 'en' : 'hi')"
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
      </svg>
      <span>{{ lang() === 'hi' ? 'English' : 'हिंदी' }}</span>
    </button>
    <button
      type="button"
      data-option="theme"
      class="flex size-9 cursor-pointer items-center justify-center rounded-[9px] border border-line bg-surface text-label transition-[background-color,transform] duration-200 hover:bg-hover active:scale-90"
      [attr.aria-label]="
        theme() === 'dark' ? t('Switch to light theme') : t('Switch to dark theme')
      "
      [title]="theme() === 'dark' ? t('Switch to light theme') : t('Switch to dark theme')"
      (click)="setTheme(theme() === 'dark' ? 'light' : 'dark')"
    >
      <svg
        width="17"
        height="17"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        @if (theme() === 'dark') {
          <circle cx="12" cy="12" r="4" />
          <path
            d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"
          />
        } @else {
          <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
        }
      </svg>
    </button>
    <button
      type="button"
      data-option="contrast"
      class="flex size-9 cursor-pointer items-center justify-center rounded-[9px] border border-line bg-surface text-label transition-colors duration-200 hover:bg-hover aria-pressed:border-accent-ink aria-pressed:bg-tint aria-pressed:text-accent-ink max-phablet:hidden"
      [attr.aria-pressed]="highContrast()"
      [attr.aria-label]="t('High contrast')"
      [title]="t('High contrast')"
      (click)="setHighContrast(!highContrast())"
    >
      <svg
        width="17"
        height="17"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" />
      </svg>
    </button>
  `,
})
export class DisplayOptions {
  protected readonly t = t;
  protected readonly lang = lang;
  protected readonly theme = theme;
  protected readonly textSize = textSize;
  protected readonly setLang = setLang;
  protected readonly setTheme = setTheme;
  protected readonly setTextSize = setTextSize;
  protected readonly highContrast = highContrast;
  protected readonly setHighContrast = setHighContrast;
  protected readonly sizes: { value: TextSize; text: string; label: string }[] = [
    { value: 'sm', text: 'A−', label: 'Smaller text' },
    { value: 'md', text: 'A', label: 'Normal text size' },
    { value: 'lg', text: 'A+', label: 'Larger text' },
  ];
}
