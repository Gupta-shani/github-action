import { TestBed } from '@angular/core/testing';
import { CountLine } from './count-line';
import type { ChartBar } from './dashboard.model';

describe('CountLine', () => {
  const bars: ChartBar[] = [
    { count: 2, label: '01/11', tip: '01/11/2026: 2 surveys' },
    { count: 0, label: '', tip: '02/11/2026: 0 surveys' },
    { count: 7, label: '03/11', tip: '03/11/2026: 7 surveys' },
  ];

  function draw(input: ChartBar[]) {
    const fixture = TestBed.createComponent(CountLine);
    fixture.componentRef.setInput('bars', input);
    fixture.componentRef.setInput('label', 'Surveys per day');
    fixture.detectChanges();
    return { fixture, host: fixture.nativeElement as HTMLElement };
  }

  it('draws the line and area over the counts, the average as a dashed line with its label, and the named days', () => {
    const { host } = draw(bars);
    expect(host.querySelector('svg')!.getAttribute('aria-label')).toBe('Surveys per day');
    expect(host.querySelector('path.line')!.getAttribute('d')).toMatch(/^M0,/);
    expect(host.querySelector('path.area')!.getAttribute('d')).toContain('Z');
    expect(host.querySelector('line.avg')).not.toBeNull();
    expect(host.querySelector('.avg-label')!.textContent).toContain('Average 3');
    expect([...host.querySelectorAll('.labels span')].map((s) => s.textContent)).toEqual([
      '01/11',
      '03/11',
    ]);
    expect(host.querySelectorAll('.dot').length).toBe(3);
  });

  it('shows the day and its count in a tip, with a guide line, while the pointer is on it', () => {
    const { fixture, host } = draw(bars);
    host.querySelectorAll('.cell')[2]!.dispatchEvent(new Event('pointerenter'));
    fixture.detectChanges();
    expect(host.querySelector('.tip')!.textContent).toContain('03/11/2026: 7 surveys');
    expect(host.querySelector('line.cursor')).not.toBeNull();
    host.querySelector('.plot')!.dispatchEvent(new Event('pointerleave'));
    fixture.detectChanges();
    expect(host.querySelector('.tip')).toBeNull();
  });

  it('shows no tip, and does not fail, when the chart changes under the pointer', () => {
    const { fixture, host } = draw(bars);
    host.querySelectorAll('.cell')[2]!.dispatchEvent(new Event('pointerenter'));
    fixture.componentRef.setInput('bars', bars.slice(0, 1));
    fixture.detectChanges();
    expect(host.querySelector('.tip')).toBeNull();
    expect(host.querySelector('line.cursor')).toBeNull();
  });

  it('draws no average line when there is nothing to count', () => {
    const { host } = draw(bars.map((bar) => ({ ...bar, count: 0 })));
    expect(host.querySelector('line.avg')).toBeNull();
    expect(host.querySelector('.avg-label')).toBeNull();
  });
});
