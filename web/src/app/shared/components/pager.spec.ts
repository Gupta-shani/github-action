import { TestBed } from '@angular/core/testing';
import { ServerPaging } from '../paging';
import { Pager } from './pager';

describe('Pager', () => {
  function setup(total: number) {
    const paging = TestBed.runInInjectionContext(() => new ServerPaging(() => undefined));
    paging.settle(total);
    const fixture = TestBed.createComponent(Pager);
    fixture.componentRef.setInput('paging', paging);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const buttons = () => [...el.querySelectorAll('button')];
    const button = (label: string) => buttons().find((b) => b.textContent?.trim() === label)!;
    const numbers = () => [...el.querySelectorAll('nav button, nav span[aria-hidden]')].map((b) => b.textContent?.trim()).slice(1, -1);
    return { fixture, el, paging, button, numbers };
  }

  it('shows nothing while the list is empty', () => {
    expect(setup(0).el.textContent?.trim()).toBe('');
  });

  it('shows the rows on view, of how many, and the page size even for one page', () => {
    const { el } = setup(7);
    expect(el.textContent).toContain('1–7 of 7');
    expect((el.querySelector('select') as HTMLSelectElement).value).toBe('25');
  });

  it('says "more than" for a list longer than the API counts', () => {
    const { el } = setup(10_001);
    expect(el.textContent).toContain('1–25 of more than 10,000');
    // a list counted in full shows its count
    expect(setup(15_025).el.textContent).toContain('1–25 of 15,025');
  });

  it('offers the first, the last and the pages around the one shown', () => {
    const { fixture, paging, numbers, button } = setup(1000);
    expect(numbers()).toEqual(['1', '2', '3', '…', '40']);
    paging.go(19);
    fixture.detectChanges();
    expect(numbers()).toEqual(['1', '…', '18', '19', '20', '21', '22', '…', '40']);
    expect(button('20').getAttribute('aria-current')).toBe('page');
    button('40').click();
    fixture.detectChanges();
    expect(paging.current()).toBe(39);
    expect(button('Next').disabled).toBe(true);
  });

  it('moves between pages, changes the page size and disables the buttons at either end', () => {
    const { fixture, el, paging, button } = setup(60);
    expect(button('Previous').disabled).toBe(true);
    button('Next').click();
    fixture.detectChanges();
    expect(el.textContent).toContain('26–50 of 60');
    const size = el.querySelector('select') as HTMLSelectElement;
    size.value = '50';
    size.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect([paging.size(), paging.current()]).toEqual([50, 0]);
    expect(el.textContent).toContain('1–50 of 60');
  });
});
