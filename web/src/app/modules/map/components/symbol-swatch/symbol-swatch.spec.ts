import { TestBed } from '@angular/core/testing';
import type { GeometryType } from '../../../../core/services/gis.service';
import type { SymbolStyle } from '../../../../shared/map/style.model';
import { SymbolSwatch } from './symbol-swatch';

const SYMBOL: SymbolStyle = {
  fillColor: '#1d4ed8',
  fillOpacity: 0.35,
  strokeColor: '#0f2236',
  strokeWidth: 9,
  strokeOpacity: 1,
  strokeDash: 'dash',
  pointShape: 'circle',
  pointSize: 8,
};

describe('SymbolSwatch', () => {
  function render(geometry: GeometryType, symbol: SymbolStyle = SYMBOL) {
    const fixture = TestBed.createComponent(SymbolSwatch);
    fixture.componentRef.setInput('symbol', symbol);
    fixture.componentRef.setInput('geometry', geometry);
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).querySelector('svg')!;
  }

  it('draws an area as a filled box with its outline', () => {
    const box = render('POLYGON').querySelector('rect')!;
    expect(box.getAttribute('fill')).toBe('#1d4ed8');
    expect(box.getAttribute('fill-opacity')).toBe('0.35');
    expect(box.getAttribute('stroke')).toBe('#0f2236');
  });

  it('never draws the outline thicker than the small picture can show', () => {
    expect(render('POLYGON').querySelector('rect')!.getAttribute('stroke-width')).toBe('4');
  });

  it('draws a point as its shape: a circle, or the path of another shape', () => {
    expect(render('POINT').querySelector('circle')).not.toBeNull();
    const star = render('POINT', { ...SYMBOL, pointShape: 'star' });
    expect(star.querySelector('circle')).toBeNull();
    expect(star.querySelector('path')).not.toBeNull();
  });

  it('draws a line without a fill', () => {
    const svg = render('LINE');
    expect(svg.querySelector('rect')).toBeNull();
    expect(svg.querySelector('circle')).toBeNull();
    expect(svg.querySelector('path')).not.toBeNull();
  });
});
