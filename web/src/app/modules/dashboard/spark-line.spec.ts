import { TestBed } from '@angular/core/testing';
import { SparkLine } from './spark-line';

describe('SparkLine', () => {
  function draw(values: number[]) {
    const fixture = TestBed.createComponent(SparkLine);
    fixture.componentRef.setInput('values', values);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('draws one point per value, the highest at the top, hidden from assistive technology', () => {
    const host = draw([0, 2, 4]);
    expect(host.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelector('polyline')!.getAttribute('points')).toBe(
      '0.0,36.0 100.0,20.0 200.0,4.0',
    );
    expect(host.querySelector('polygon')!.getAttribute('points')).toBe(
      '0,40 0.0,36.0 100.0,20.0 200.0,4.0 200,40',
    );
  });

  it('draws a flat line for a period without any, and nothing for a single value', () => {
    expect(draw([0, 0]).querySelector('polyline')!.getAttribute('points')).toBe(
      '0.0,36.0 200.0,36.0',
    );
    expect(draw([3]).querySelector('svg')).toBeNull();
  });
});
