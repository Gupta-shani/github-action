import type { Map as MapLibreMap } from 'maplibre-gl';
import { POINT_SHAPES, type PointShape } from './style.model';

/** A signed distance field of a shape, so the map can colour and outline the icon like any other symbol. */
function shapeImage(shape: PointShape): ImageData {
  const size = 64;
  const scale = 4;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size * scale;
  const context = canvas.getContext('2d')!;
  context.scale(scale, scale);
  context.fillStyle = '#000';
  context.beginPath();
  const c = size / 2;
  const r = 20;
  switch (shape) {
    case 'circle':
      context.arc(c, c, r, 0, Math.PI * 2);
      break;
    case 'square':
      context.rect(c - r * 0.86, c - r * 0.86, r * 1.72, r * 1.72);
      break;
    case 'triangle':
      context.moveTo(c, c - r);
      context.lineTo(c + r * 0.95, c + r * 0.78);
      context.lineTo(c - r * 0.95, c + r * 0.78);
      break;
    case 'diamond':
      context.moveTo(c, c - r);
      context.lineTo(c + r * 0.8, c);
      context.lineTo(c, c + r);
      context.lineTo(c - r * 0.8, c);
      break;
    case 'star':
      for (let i = 0; i < 10; i++) {
        const radius = i % 2 === 0 ? r : r * 0.45;
        const angle = (Math.PI / 5) * i - Math.PI / 2;
        context.lineTo(c + radius * Math.cos(angle), c + radius * Math.sin(angle));
      }
      break;
    case 'cross':
      context.rect(c - r, c - r * 0.3, r * 2, r * 0.6);
      context.rect(c - r * 0.3, c - r, r * 0.6, r * 2);
      break;
  }
  context.closePath();
  context.fill();
  const mask = context.getImageData(0, 0, size * scale, size * scale).data;
  const inside = (x: number, y: number) => mask[(y * size * scale + x) * 4 + 3]! > 127;
  const radius = 8;
  const out = new ImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cx = x * scale + scale / 2;
      const cy = y * scale + scale / 2;
      const here = inside(cx, cy);
      let nearest = radius * scale;
      // Distance to the nearest pixel on the other side of the edge, searched in the hi-res mask.
      for (let dy = -radius * scale; dy <= radius * scale; dy += 2) {
        for (let dx = -radius * scale; dx <= radius * scale; dx += 2) {
          const px = cx + dx;
          const py = cy + dy;
          if (px < 0 || py < 0 || px >= size * scale || py >= size * scale) continue;
          if (inside(px, py) !== here) nearest = Math.min(nearest, Math.hypot(dx, dy));
        }
      }
      const signed = ((here ? -1 : 1) * nearest) / scale;
      out.data[(y * size + x) * 4 + 3] = Math.max(
        0,
        Math.min(255, Math.round(255 - 255 * (signed / radius + 0.25))),
      );
    }
  }
  return out;
}

/**
 * Point shapes are drawn the first time a style asks for them (making all six up front costs every map a tenth of a
 * second). Shared by the portal map and the mobile app's map page.
 */
export function drawShapesOnDemand(map: MapLibreMap): void {
  map.on('styleimagemissing', (event) => {
    const shape = /^shape-(.+)$/.exec(event.id)?.[1] as PointShape | undefined;
    if (shape && POINT_SHAPES.includes(shape) && !map.hasImage(event.id)) {
      map.addImage(event.id, shapeImage(shape), { sdf: true });
    }
  });
}
