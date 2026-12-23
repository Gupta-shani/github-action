import type * as GeoJSON from 'geojson';
import type { Position } from './geo-math';

/** Where a pointer snapped: onto a plot's corner, or onto one of its sides. */
export interface Snapped {
  position: Position;
  kind: 'corner' | 'edge';
}

/** Screen pixels of a map position, and the reverse (the map's own project/unproject). */
export interface Screen {
  project(position: Position): { x: number; y: number };
}

interface Ring {
  points: Position[];
  west: number;
  south: number;
  east: number;
  north: number;
}

/**
 * The corners and sides of nearby plots, to snap a drawn corner onto (as desktop GIS editors do). The tolerance is in
 * screen pixels, so snapping feels the same at every zoom. A corner within reach wins over a side.
 */
export class SnapIndex {
  private readonly rings: Ring[] = [];

  constructor(shapes: (GeoJSON.Polygon | GeoJSON.MultiPolygon)[]) {
    for (const shape of shapes) {
      const polygons = shape.type === 'Polygon' ? [shape.coordinates] : shape.coordinates;
      for (const ring of polygons.flat()) {
        const points = ring as Position[];
        if (points.length < 2) continue;
        let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
        for (const [lon, lat] of points) {
          if (lon! < west) west = lon!;
          if (lon! > east) east = lon!;
          if (lat! < south) south = lat!;
          if (lat! > north) north = lat!;
        }
        this.rings.push({ points, west, east, south, north });
      }
    }
  }

  get size(): number {
    return this.rings.length;
  }

  /**
   * The corner or side nearest to `pointer` within `reachPx`, or null. `reachDeg` is the same reach in degrees (both
   * ways), used only to skip rings that are far away.
   */
  snap(pointer: Position, screen: Screen, reachPx: number, reachDeg: number): Snapped | null {
    const at = screen.project(pointer);
    let corner: { position: Position; px: number } | null = null;
    let edge: { position: Position; px: number } | null = null;
    for (const ring of this.rings) {
      if (
        pointer[0] < ring.west - reachDeg ||
        pointer[0] > ring.east + reachDeg ||
        pointer[1] < ring.south - reachDeg ||
        pointer[1] > ring.north + reachDeg
      ) {
        continue;
      }
      let previous = screen.project(ring.points[0]!);
      for (let i = 0; i < ring.points.length; i++) {
        const point = ring.points[i]!;
        const here = i === 0 ? previous : screen.project(point);
        const px = Math.hypot(here.x - at.x, here.y - at.y);
        if (px <= reachPx && (!corner || px < corner.px)) corner = { position: point, px };
        if (i > 0) {
          const from = ring.points[i - 1]!;
          const dx = here.x - previous.x;
          const dy = here.y - previous.y;
          const length = dx * dx + dy * dy;
          if (length > 0) {
            const t = Math.max(
              0,
              Math.min(1, ((at.x - previous.x) * dx + (at.y - previous.y) * dy) / length),
            );
            const ex = previous.x + t * dx - at.x;
            const ey = previous.y + t * dy - at.y;
            const edgePx = Math.hypot(ex, ey);
            if (edgePx <= reachPx && (!edge || edgePx < edge.px)) {
              edge = {
                position: [from[0] + t * (point[0] - from[0]), from[1] + t * (point[1] - from[1])],
                px: edgePx,
              };
            }
          }
        }
        previous = here;
      }
    }
    if (corner) return { position: corner.position, kind: 'corner' };
    return edge ? { position: edge.position, kind: 'edge' } : null;
  }
}
