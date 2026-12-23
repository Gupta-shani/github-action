import { TestBed } from '@angular/core/testing';
import { ServerPaging } from './paging';

describe('ServerPaging', () => {
  function setup() {
    let loads = 0;
    const paging = TestBed.runInInjectionContext(() => new ServerPaging(() => loads++));
    return { paging, loads: () => loads };
  }

  it('asks for 25 rows from the page shown, and loads again on a new page only', () => {
    const { paging, loads } = setup();
    paging.settle(60);
    expect([paging.pages(), paging.current(), paging.firstSerial(), paging.lastSerial()]).toEqual([3, 0, 1, 25]);
    paging.go(2);
    expect(paging.query()).toEqual({ q: '', limit: 25, offset: 50 });
    expect(paging.pageQuery()).toEqual({ page: 3, pageSize: 25 });
    expect([paging.firstSerial(), paging.lastSerial()]).toEqual([51, 60]);
    paging.go(9);
    expect(loads()).toBe(1);
  });

  it('takes another page size from the first page, and refuses sizes it does not offer', () => {
    const { paging, loads } = setup();
    paging.settle(300);
    paging.go(3);
    paging.resize(100);
    expect([paging.current(), paging.pages(), loads()]).toEqual([0, 3, 2]);
    expect(paging.query()).toEqual({ q: '', limit: 100, offset: 0 });
    paging.resize(100);
    paging.resize(7);
    expect([paging.size(), loads()]).toEqual([100, 2]);
  });

  it('searches the first page once typing pauses, sending only the last words', async () => {
    const { paging, loads } = setup();
    paging.settle(30);
    paging.go(1);
    paging.search('ra');
    paging.search(' ravi ');
    expect(loads()).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(loads()).toBe(2);
    expect(paging.query()).toEqual({ q: 'ravi', limit: 25, offset: 0 });
    expect(paging.pageQuery()).toEqual({ q: 'ravi', page: 1, pageSize: 25 });
    paging.search('ravi ');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(loads()).toBe(2);
  });

  it('shows only the answer of the latest load', () => {
    const { paging } = setup();
    const first = paging.begin();
    const second = paging.begin();
    expect([paging.latest(first), paging.latest(second)]).toEqual([false, true]);
  });

  it('loads the last page instead when the list got shorter than the page asked for', () => {
    const { paging, loads } = setup();
    paging.settle(51);
    paging.go(2);
    expect(paging.settle(50)).toBe(true);
    expect([paging.current(), loads()]).toEqual([1, 2]);
    expect(paging.settle(50)).toBe(false);
  });
});
