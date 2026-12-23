import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { testLayer } from '../../../../shared/map/testing';
import { GIS_API } from '../../../../core/services/gis.service';
import { AttributeTable } from './attribute-table';

const PAGE = {
  total: 2,
  rows: [
    { id: 11, properties: { NAME: 'Bithoor', POPULATION: 11300 } },
    { id: 12, properties: { NAME: 'Kalyanpur', POPULATION: 52000 } },
  ],
};

describe('AttributeTable', () => {
  async function setup(answer: 'rows' | 'fail' = 'rows') {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(AttributeTable);
    fixture.componentRef.setInput('layer', testLayer());
    fixture.detectChanges();
    const first = http.expectOne((r) => r.url === `${GIS_API}/layers/3/features`);
    if (answer === 'rows') {
      first.flush(PAGE);
    } else {
      first.flush(
        { message: 'This layer is no longer available' },
        { status: 404, statusText: 'Not Found' },
      );
    }
    await fixture.whenStable();
    fixture.detectChanges();
    return { http, fixture, first, el: fixture.nativeElement as HTMLElement };
  }

  it('asks for the first page of the layer and shows a column per attribute', async () => {
    const { first, el } = await setup();
    expect(first.request.params.get('offset')).toBe('0');
    const headers = [...el.querySelectorAll('thead th')]
      .map((th) => th.textContent?.trim())
      .join(' ');
    expect(headers).toContain('NAME');
    expect(headers).toContain('POPULATION');
  });

  it('shows the rows, with numbers written the Indian way, and how many there are', async () => {
    const { el } = await setup();
    const body = el.querySelector('tbody')!.textContent!;
    expect(body).toContain('Bithoor');
    expect(body).toContain('52,000');
    expect(el.textContent).toContain('1–2 of 2');
  });

  it('tells the map which feature was picked', async () => {
    const { fixture, el } = await setup();
    const picked: number[] = [];
    fixture.componentInstance.picked.subscribe((id) => picked.push(id));
    el.querySelector<HTMLElement>('tbody tr')!.click();
    expect(picked).toEqual([11]);
  });

  it('reports that it was closed', async () => {
    const { fixture, el } = await setup();
    let closed = false;
    fixture.componentInstance.closed.subscribe(() => (closed = true));
    el.querySelector<HTMLButtonElement>('button[aria-label="Close the attribute table"]')!.click();
    expect(closed).toBe(true);
  });

  it('keeps the sort when the same layer comes again with new data, and starts clean for another layer', async () => {
    const { http, fixture } = await setup();
    (fixture.componentInstance as unknown as { sortBy(column: string): void }).sortBy('NAME');
    http.expectOne((r) => r.url === `${GIS_API}/layers/3/features`).flush(PAGE);
    fixture.componentRef.setInput('layer', { ...testLayer(), version: 9 });
    fixture.detectChanges();
    const again = http.expectOne((r) => r.url === `${GIS_API}/layers/3/features`);
    expect(again.request.params.get('sort')).toBe('NAME');
    again.flush(PAGE);
    fixture.componentRef.setInput('layer', { ...testLayer(), id: 4 });
    fixture.detectChanges();
    const other = http.expectOne((r) => r.url === `${GIS_API}/layers/4/features`);
    expect(other.request.params.get('sort')).toBeNull();
  });

  it('shows the reason when the rows cannot be read', async () => {
    const { el } = await setup('fail');
    expect(el.textContent).toContain('This layer is no longer available');
  });
});
