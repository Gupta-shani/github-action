import { TestBed } from '@angular/core/testing';
import { PlotSketch } from './plot-sketch';

describe('PlotSketch', () => {
  function draw(inputs: Record<string, unknown>) {
    const fixture = TestBed.createComponent(PlotSketch);
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }
  const square = (d: number) => ({
    type: 'Polygon',
    coordinates: [
      [
        [80, 27],
        [80 + d, 27],
        [80 + d, 27 + d],
        [80, 27 + d],
        [80, 27],
      ],
    ],
  });

  it('draws the plot, the old shape, the map point and the phone with a line to it', () => {
    const el = draw({
      shape: square(0.001),
      oldShape: square(0.0008),
      mapPoint: { lat: 27.0005, lon: 80.0005 },
      phone: { lat: 27.002, lon: 80.0005 },
    });
    expect(el.querySelectorAll('path').length).toBe(3); // plot, old shape, map pin
    expect(el.querySelector('path[stroke-dasharray]')).not.toBeNull();
    expect(el.querySelector('line')).not.toBeNull();
    expect(el.textContent).toContain('Shape before');
    const xs = [...el.querySelectorAll('circle')].map((c) => Number(c.getAttribute('cx')));
    expect(xs.every((x) => x >= 0 && x <= 320)).toBe(true);
  });

  it('draws a point plot as a dot and nothing at all without data', () => {
    expect(
      draw({ shape: { type: 'Point', coordinates: [80, 27] } }).querySelectorAll('circle').length,
    ).toBe(1);
    const empty = draw({});
    expect(empty.querySelectorAll('path, circle, line').length).toBe(0);
    expect(empty.textContent).not.toContain('Shape before');
    expect(empty.textContent).not.toContain('Phone'); // a change made on the web map has no phone
  });
});
