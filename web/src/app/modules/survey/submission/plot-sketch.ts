import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { t } from '../../../core/i18n';
import type { Geometry, Point } from '../../../core/services/survey.service';

const W = 320;
const H = 180;
const PAD = 16;

type Ring = [number, number][];

/** Every ring (or line, or single point) of a GeoJSON geometry, as [lon, lat] lists. */
function rings(geometry: Geometry | null): Ring[] {
  if (!geometry) return [];
  const c = geometry.coordinates as unknown;
  switch (geometry.type) {
    case 'Point':
      return [[c as [number, number]]];
    case 'MultiPoint':
    case 'LineString':
      return [c as Ring];
    case 'Polygon':
    case 'MultiLineString':
      return c as Ring[];
    case 'MultiPolygon':
      return (c as Ring[][]).flat();
    default:
      return [];
  }
}

/**
 * A small drawing of where things are: the plot's shape (before and after an edit), the point picked on the map and the
 * phone's own position, with a line between the phone and the plot. Not a map: just their places relative to each other.
 */
@Component({
  selector: 'app-plot-sketch',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg
      [attr.viewBox]="'0 0 ' + width + ' ' + height"
      class="h-auto w-full rounded-lg border border-line bg-surface-2"
      role="img"
      [attr.aria-label]="t('Plot, map point and phone position')"
    >
      @for (path of drawn().old; track $index) {
        <path
          [attr.d]="path"
          fill="none"
          stroke="#B4453C"
          stroke-width="1.5"
          stroke-dasharray="4 3"
        />
      }
      @for (path of drawn().now; track $index) {
        <path [attr.d]="path" class="fill-accent/15 stroke-accent" stroke-width="2" />
      }
      @for (part of drawn().parts; track $index) {
        <path
          [attr.d]="part.d"
          fill="#D9962B"
          fill-opacity="0.18"
          stroke="#D9962B"
          stroke-width="2"
        />
      }
      @for (label of drawn().labels; track $index) {
        <text
          [attr.x]="label.x"
          [attr.y]="label.y"
          text-anchor="middle"
          dominant-baseline="middle"
          class="fill-ink text-[0.6875rem] font-semibold"
        >
          {{ label.no }}
        </text>
      }
      @for (dot of drawn().dots; track $index) {
        <circle
          [attr.cx]="dot.x"
          [attr.cy]="dot.y"
          r="5"
          class="fill-accent stroke-surface"
          stroke-width="1.5"
        />
      }
      @if (drawn().phone; as phone) {
        @if (drawn().map; as m) {
          <line
            [attr.x1]="phone.x"
            [attr.y1]="phone.y"
            [attr.x2]="m.x"
            [attr.y2]="m.y"
            stroke="#D9962B"
            stroke-dasharray="3 3"
          />
        }
        <circle
          [attr.cx]="phone.x"
          [attr.cy]="phone.y"
          r="6"
          fill="#D9962B"
          stroke="white"
          stroke-width="1.5"
        />
      }
      @if (drawn().map; as m) {
        <path
          [attr.d]="'M' + m.x + ' ' + (m.y - 12) + ' l-5 -9 a6 6 0 1 1 10 0 z'"
          fill="#1B3F73"
          stroke="white"
          stroke-width="1"
        />
      }
    </svg>
    <div class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
      <span
        ><span class="mr-1 inline-block size-2.5 rounded-sm bg-accent align-middle"></span
        >{{ t('Plot') }}</span
      >
      @if (parts().length) {
        <span
          ><span class="mr-1 inline-block size-2.5 rounded-sm bg-[#D9962B] align-middle"></span
          >{{ t('New sub-plots') }}</span
        >
      }
      @if (oldShape()) {
        <span
          ><span
            class="mr-1 inline-block size-2.5 border border-dashed border-[#B4453C] align-middle"
          ></span
          >{{ t('Shape before') }}</span
        >
      }
      <span
        ><span class="mr-1 inline-block size-2.5 rounded-full bg-[#1B3F73] align-middle"></span
        >{{ t('Map point') }}</span
      >
      @if (phone()) {
        <span
          ><span class="mr-1 inline-block size-2.5 rounded-full bg-[#D9962B] align-middle"></span
          >{{ t('Phone') }}</span
        >
      }
    </div>
  `,
})
export class PlotSketch {
  protected readonly t = t;
  protected readonly width = W;
  protected readonly height = H;
  readonly shape = input<Geometry | null>(null);
  /** A divided plot: the number of the part that kept it (shown on that part). */
  readonly shapeNo = input<string | null>(null);
  /** A divided plot: its other parts, each with its new number. */
  readonly parts = input<{ no: string; geometry: Geometry }[]>([]);
  readonly oldShape = input<Geometry | null>(null);
  readonly mapPoint = input<Point | null>(null);
  readonly phone = input<Point | null>(null);

  protected readonly drawn = computed(() => {
    const now = rings(this.shape());
    const old = rings(this.oldShape());
    const parts = this.parts().map((part) => ({ no: part.no, rings: rings(part.geometry) }));
    const points: [number, number][] = [
      ...now.flat(),
      ...old.flat(),
      ...parts.flatMap((part) => part.rings.flat()),
    ];
    const map = this.mapPoint();
    const phone = this.phone();
    if (map) points.push([map.lon, map.lat]);
    if (phone) points.push([phone.lon, phone.lat]);
    if (points.length === 0)
      return { now: [], old: [], parts: [], labels: [], dots: [], map: null, phone: null };
    // Metres are nearly square at these sizes: longitude is scaled by the cosine of the latitude.
    const lat0 = points.reduce((sum, [, lat]) => sum + lat, 0) / points.length;
    const kx = Math.cos((lat0 * Math.PI) / 180);
    const xs = points.map(([lon]) => lon * kx);
    const ys = points.map(([, lat]) => lat);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const span = Math.max(x1 - x0, y1 - y0, 1e-6);
    const scale = Math.min((W - 2 * PAD) / span, (H - 2 * PAD) / span);
    const ox = (W - (x1 - x0) * scale) / 2;
    const oy = (H - (y1 - y0) * scale) / 2;
    const at = (lon: number, lat: number) => ({
      x: ox + (lon * kx - x0) * scale,
      y: H - (oy + (lat - y0) * scale),
    });
    const path = (ring: Ring) =>
      ring
        .map(
          ([lon, lat], i) =>
            `${i ? 'L' : 'M'}${at(lon, lat).x.toFixed(1)} ${at(lon, lat).y.toFixed(1)}`,
        )
        .join(' ') + (ring.length > 2 ? ' Z' : '');
    // A label sits at the middle of the part's outline (its first ring).
    const middle = (ring: Ring) =>
      at(
        ring.reduce((sum, [lon]) => sum + lon, 0) / ring.length,
        ring.reduce((sum, [, lat]) => sum + lat, 0) / ring.length,
      );
    const shapeNo = this.shapeNo();
    const labels = [
      ...(shapeNo && now[0] ? [{ no: shapeNo, ...middle(now[0]) }] : []),
      ...parts
        .filter((part) => part.rings[0])
        .map((part) => ({ no: part.no, ...middle(part.rings[0]!) })),
    ];
    return {
      parts: parts.flatMap((part) =>
        part.rings.filter((ring) => ring.length > 1).map((ring) => ({ d: path(ring) })),
      ),
      labels,
      now: now.filter((ring) => ring.length > 1).map(path),
      old: old.filter((ring) => ring.length > 1).map(path),
      dots: now.filter((ring) => ring.length === 1).map(([[lon, lat]]) => at(lon!, lat!)),
      map: map ? at(map.lon, map.lat) : null,
      phone: phone ? at(phone.lon, phone.lat) : null,
    };
  });
}
