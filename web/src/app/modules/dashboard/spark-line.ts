import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** A small line of numbers (one per day) under a summary card, drawn in the text colour of where it sits. */
@Component({
  selector: 'app-spark-line',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block', 'aria-hidden': 'true' },
  template: `
    @if (shape(); as line) {
      <svg class="spark" viewBox="0 0 200 40" preserveAspectRatio="none">
        <polygon class="spark-area" [attr.points]="line.area" />
        <polyline class="spark-line" [attr.points]="line.line" />
        <polyline class="spark-trace" [attr.points]="line.line" />
      </svg>
    }
  `,
  styles: `
    .spark {
      display: block;
      width: 100%;
      height: 2.5rem;
      overflow: visible;
      animation: spark-in 1s cubic-bezier(0.22, 1, 0.36, 1) 0.2s backwards;
    }
    .spark-line {
      fill: none;
      stroke: currentColor;
      stroke-width: 1.8;
      stroke-linejoin: round;
      vector-effect: non-scaling-stroke;
    }
    .spark-area {
      fill: currentColor;
      opacity: 0.12;
      transition: opacity 0.24s ease 0.14s;
    }
    .spark-line {
      transition: opacity 0.2s ease 0.14s;
    }
    /* Under the pointer the card's line is drawn again, thicker, from left to right. */
    .spark-trace {
      fill: none;
      stroke: currentColor;
      stroke-width: 2.6;
      stroke-linecap: round;
      stroke-linejoin: round;
      vector-effect: non-scaling-stroke;
      clip-path: inset(-4px 100% -4px 0);
      transition: clip-path 0.12s ease-out;
    }
    :host-context(.kc:hover) .spark-trace,
    :host-context(.kc:focus-visible) .spark-trace {
      clip-path: inset(-4px -4px -4px 0);
      transition: clip-path 0.24s cubic-bezier(0.4, 0, 0.2, 1) 0.14s;
    }
    :host-context(.kc:hover) .spark-area,
    :host-context(.kc:focus-visible) .spark-area {
      opacity: 0.22;
    }
    :host-context(.kc:hover) .spark-line,
    :host-context(.kc:focus-visible) .spark-line {
      opacity: 0.35;
    }
    @media (prefers-reduced-motion: reduce) {
      .spark-trace {
        transition: none;
      }
    }
    @keyframes spark-in {
      from {
        clip-path: inset(-4px 100% -4px 0);
      }
      to {
        clip-path: inset(-4px -4px -4px 0);
      }
    }
  `,
})
export class SparkLine {
  readonly values = input.required<number[]>();

  protected readonly shape = computed(() => {
    const values = this.values();
    if (values.length < 2) return null;
    const top = Math.max(1, ...values);
    const line = values
      .map(
        (v, i) =>
          `${((i / (values.length - 1)) * 200).toFixed(1)},${(36 - (v / top) * 32).toFixed(1)}`,
      )
      .join(' ');
    return { line, area: `0,40 ${line} 200,40` };
  });
}
