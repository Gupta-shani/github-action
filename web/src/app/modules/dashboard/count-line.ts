import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import type { ChartBar } from './dashboard.model';
import { t } from '../../core/i18n';

const W = 560;
const H = 150;
const BASE = 130;
const TALL = 112;

/**
 * Surveys per day or per week as a line over a soft area (the v2 board's chart), a dashed line at the average with its
 * label, and the day's date and count in a dark tip while the pointer is over it.
 */
@Component({
  selector: 'app-count-line',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="plot" (pointerleave)="hover.set(null)">
      <svg
        [attr.viewBox]="'0 0 ' + width + ' ' + height"
        preserveAspectRatio="none"
        role="img"
        [attr.aria-label]="label()"
      >
        <defs>
          <linearGradient id="count-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--chart)" stop-opacity=".45" />
            <stop offset="100%" stop-color="var(--chart)" stop-opacity="0" />
          </linearGradient>
        </defs>
        @if (view().avgY !== null) {
          <line
            class="avg"
            x1="0"
            [attr.y1]="view().avgY"
            [attr.x2]="width"
            [attr.y2]="view().avgY"
          />
        }
        <line class="base" x1="0" [attr.y1]="base" [attr.x2]="width" [attr.y2]="base" />
        <path class="area" [attr.d]="view().area" fill="url(#count-area)" />
        <path class="line" [attr.d]="view().line" />
        @if (active(); as p) {
          <line class="cursor" [attr.x1]="p.x" y1="0" [attr.x2]="p.x" [attr.y2]="base" />
        }
      </svg>
      @for (p of view().points; track $index; let i = $index) {
        @if (hover() === i || view().points.length <= 10) {
          <span
            class="dot"
            [class.on]="hover() === i"
            aria-hidden="true"
            [style.left.%]="(p.x / width) * 100"
            [style.top.%]="(p.y / height) * 100"
          ></span>
        }
      }
      <div class="cells">
        @for (p of view().points; track $index; let i = $index) {
          <div class="cell" (pointerenter)="hover.set(i)"></div>
        }
      </div>
      @if (view().avgY !== null) {
        <span class="avg-label" [style.top.%]="(view().avgY! / height) * 100">{{
          t('Average {0}', view().avg)
        }}</span>
      }
      @if (active(); as p) {
        <div
          class="tip"
          role="status"
          [style.left.%]="(p.x / width) * 100"
          [style.transform]="
            p.x < 90 ? 'none' : p.x > width - 90 ? 'translateX(-100%)' : 'translateX(-50%)'
          "
        >
          {{ p.tip }}
        </div>
      }
    </div>
    <div class="labels">
      @for (p of view().labelled; track $index) {
        <span>{{ p.label }}</span>
      }
    </div>
  `,
  styles: `
    .plot {
      --chart: var(--color-accent);
      position: relative;
      height: 150px;
    }
    :host-context([data-theme='dark']) .plot {
      --chart: #3cc4bc;
    }
    svg {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
    }
    .line {
      fill: none;
      stroke: var(--chart);
      stroke-width: 2.5;
      stroke-linejoin: round;
      stroke-linecap: round;
      vector-effect: non-scaling-stroke;
    }
    .area {
      opacity: 0.5;
      animation: area-in 0.9s ease-out backwards;
    }
    .avg {
      stroke: var(--chart);
      stroke-width: 1.2;
      stroke-dasharray: 3 4;
      vector-effect: non-scaling-stroke;
    }
    .base {
      stroke: var(--color-line);
      stroke-width: 1;
      vector-effect: non-scaling-stroke;
    }
    .cursor {
      stroke: var(--color-accent-ink);
      stroke-width: 1;
      stroke-dasharray: 2 3;
      vector-effect: non-scaling-stroke;
    }
    .dot {
      position: absolute;
      width: 10px;
      height: 10px;
      margin: -5px 0 0 -5px;
      box-sizing: border-box;
      border-radius: 50%;
      background: var(--color-surface);
      border: 2px solid var(--chart);
      pointer-events: none;
      transition: transform 0.15s;
    }
    .dot.on {
      transform: scale(1.35);
    }
    .cells {
      position: absolute;
      inset: 0;
      display: flex;
    }
    .cell {
      flex: 1;
    }
    .avg-label {
      position: absolute;
      left: 6px;
      transform: translateY(-120%);
      padding: 0 4px;
      border-radius: 4px;
      background: var(--color-surface);
      font-size: 11px;
      font-weight: 700;
      color: var(--color-accent-ink);
      pointer-events: none;
    }
    .tip {
      position: absolute;
      top: 0;
      padding: 6px 10px;
      border-radius: 8px;
      background: var(--color-header);
      color: #fff;
      font-size: 12px;
      font-weight: 600;
      white-space: nowrap;
      pointer-events: none;
      box-shadow: var(--shadow-pop);
      animation: tip-in 0.12s ease-out;
    }
    .labels {
      display: flex;
      justify-content: space-between;
      margin-top: 0.5rem;
      font-size: 11px;
      color: var(--color-muted);
    }
    @keyframes area-in {
      from {
        opacity: 0;
        transform: translateY(8px);
      }
    }
    @keyframes tip-in {
      from {
        opacity: 0;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .area,
      .tip {
        animation: none;
      }
      .dot {
        transition: none;
      }
    }
  `,
})
export class CountLine {
  protected readonly t = t;
  protected readonly width = W;
  protected readonly height = H;
  protected readonly base = BASE;
  readonly bars = input.required<ChartBar[]>();
  readonly label = input('');
  protected readonly hover = signal<number | null>(null);

  /** The point under the pointer; none when the pointer's place no longer exists (the chart changed from days to weeks). */
  protected readonly active = computed(() => {
    const at = this.hover();
    return at === null ? null : (this.view().points[at] ?? null);
  });

  protected readonly view = computed(() => {
    const bars = this.bars();
    const counts = bars.map((b) => b.count);
    const top = Math.max(1, ...counts);
    const total = counts.reduce((a, b) => a + b, 0);
    const avg = bars.length ? Math.round((total / bars.length) * 10) / 10 : 0;
    const points = bars.map((bar, i) => ({
      ...bar,
      x: bars.length > 1 ? Math.round((i / (bars.length - 1)) * W * 10) / 10 : W / 2,
      y: BASE - Math.round((bar.count / top) * TALL * 10) / 10,
    }));
    const line = points.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join(' ');
    const first = points[0];
    const last = points[points.length - 1];
    return {
      points,
      line,
      area: first && last ? `${line} L${last.x},${BASE} L${first.x},${BASE} Z` : '',
      labelled: points.filter((p) => p.label),
      avg,
      avgY: total > 0 ? BASE - (avg / top) * TALL : null,
    };
  });
}
